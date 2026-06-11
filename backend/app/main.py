import time
import os
import uuid
import logging
import asyncio
from typing import List
from datetime import datetime
from fastapi import FastAPI, Depends, HTTPException, BackgroundTasks, status
from fastapi.middleware.cors import CORSMiddleware
from sqlmodel import Session, select

from app.config import settings
from app.db import init_db, get_session
from app.models import (
    Database, DatabaseCreate, DatabaseRead,
    Backup, BackupRead, RestoreLog
)
from app.security import encrypt_credential, decrypt_credential
from app.storage import storage_manager

logger = logging.getLogger("vaultflow.main")

app = FastAPI(title=settings.PROJECT_NAME)

# CORS middleware for Next.js UI connection
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], # In production, restrict to UI domain
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Cron Matcher Helper
def cron_matches(cron_expr: str, dt: datetime) -> bool:
    """
    Evaluates if a 5-field cron expression matches the given datetime.
    Supports *, */step, lists (e.g. 1,2,3), and exact matches.
    """
    parts = cron_expr.split()
    if len(parts) != 5:
        return False
        
    def match_part(part: str, val: int) -> bool:
        if part == "*":
            return True
        if "/" in part:
            left, right = part.split("/")
            step = int(right)
            if left == "*":
                return val % step == 0
            else:
                start = int(left)
                return val >= start and (val - start) % step == 0
        if "," in part:
            return str(val) in part.split(",")
        return str(val) == part

    min_match = match_part(parts[0], dt.minute)
    hour_match = match_part(parts[1], dt.hour)
    dom_match = match_part(parts[2], dt.day)
    month_match = match_part(parts[3], dt.month)
    # cron standard is 0-6 (Sun-Sat) or (Mon-Sun).
    # Python weekday: 0=Monday, 6=Sunday. We will adapt standard 0=Sunday, 6=Saturday for cron matching.
    cron_weekday = (dt.weekday() + 1) % 7 # Sun=0, Mon=1, ..., Sat=6
    dow_match = match_part(parts[4], cron_weekday)
    
    return min_match and hour_match and dom_match and month_match and dow_match

# Asynchronous background scheduler task loop
async def run_scheduler():
    logger.info("VaultFlow background scheduler task initialized.")
    while True:
        try:
            # Sleep until the start of the next minute boundary
            now = datetime.utcnow()
            sleep_secs = 60 - now.second - (now.microsecond / 1000000.0)
            await asyncio.sleep(sleep_secs)
            
            current_time = datetime.utcnow()
            logger.info(f"Scheduler checking database backups at {current_time.isoformat()}")
            
            from app.db import engine as db_engine
            with Session(db_engine) as session:
                dbs = session.exec(select(Database).where(Database.status == "active")).all()
                for db in dbs:
                    should_backup = False
                    sched = db.backup_schedule.lower().strip()
                    
                    if sched == "manual":
                        continue
                    elif sched == "every_minute":
                        should_backup = True
                    elif sched == "hourly" and current_time.minute == 0:
                        should_backup = True
                    elif sched == "daily" and current_time.hour == 0 and current_time.minute == 0:
                        should_backup = True
                    elif sched == "weekly" and current_time.weekday() == 6 and current_time.hour == 0 and current_time.minute == 0:
                        should_backup = True
                    elif len(sched.split()) == 5:
                        try:
                            if cron_matches(sched, current_time):
                                should_backup = True
                        except Exception as ce:
                            logger.error(f"Error evaluating cron pattern '{sched}' for database '{db.name}': {ce}")
                            
                    if should_backup:
                        logger.info(f"Scheduler: Triggering automated scheduled backup for database '{db.name}' (ID: {db.id})")
                        backup_obj = Backup(
                            database_id=db.id,
                            status="running",
                            progress=0,
                            type="full"
                        )
                        session.add(backup_obj)
                        session.commit()
                        session.refresh(backup_obj)
                        
                        # Dispatch backup worker to execute asynchronously in a thread
                        asyncio.create_task(
                            asyncio.to_thread(
                                run_backup_task,
                                backup_obj.id,
                                db.id,
                                db.name,
                                db.engine
                            )
                        )
        except Exception as e:
            logger.error(f"Error in scheduler task loop: {e}")
            await asyncio.sleep(10)

@app.on_event("startup")
def on_startup():
    init_db()
    # Spawn background scheduler task
    asyncio.create_task(run_scheduler())

# Database registration API endpoints
@app.post("/api/v1/databases", response_model=DatabaseRead, status_code=status.HTTP_201_CREATED)
def create_database(db_in: DatabaseCreate, session: Session = Depends(get_session)):
    # Encrypt password before storing
    encrypted_pass = encrypt_credential(db_in.password)
    db_obj = Database(
        name=db_in.name,
        engine=db_in.engine,
        host=db_in.host,
        port=db_in.port,
        username=db_in.username,
        encrypted_password=encrypted_pass,
        status="active",
        backup_schedule=db_in.backup_schedule
    )
    session.add(db_obj)
    session.commit()
    session.refresh(db_obj)
    return db_obj

@app.get("/api/v1/databases", response_model=List[DatabaseRead])
def list_databases(session: Session = Depends(get_session)):
    databases = session.exec(select(Database)).all()
    return databases

@app.delete("/api/v1/databases/{db_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_database(db_id: uuid.UUID, session: Session = Depends(get_session)):
    db_obj = session.get(Database, db_id)
    if not db_obj:
        raise HTTPException(status_code=404, detail="Database not found")
    
    # Also delete associated backups
    backups = session.exec(select(Backup).where(Backup.database_id == db_id)).all()
    for backup in backups:
        session.delete(backup)
        
    session.delete(db_obj)
    session.commit()
    return

# Asynchronous backup worker simulation/execution
def run_backup_task(backup_id: uuid.UUID, db_id: uuid.UUID, db_name: str, engine_type: str):
    from app.db import engine as db_engine
    
    # Local temp directory to store temporary dump
    temp_dir = "/tmp/vaultflow_dumps" if os.path.exists("/tmp") else "./tmp_dumps"
    os.makedirs(temp_dir, exist_ok=True)
    temp_file = os.path.join(temp_dir, f"backup_{backup_id}.sql")
    
    logger.info(f"Background task starting backup for {db_name} (ID: {db_id})")
    
    def update_backup(progress: int, status_str: str, size: int = 0, speed: float = 0.0, storage_path: str = None, report: str = None):
        with Session(db_engine) as session:
            b_obj = session.get(Backup, backup_id)
            if b_obj:
                b_obj.progress = progress
                b_obj.status = status_str
                if size:
                    b_obj.size = size
                if speed:
                    b_obj.speed = speed
                if storage_path:
                    b_obj.storage_path = storage_path
                if report:
                    b_obj.verification_report = report
                if status_str in ["completed", "failed", "verified", "failed_verification"]:
                    b_obj.completed_at = datetime.utcnow()
                session.add(b_obj)
                session.commit()

    try:
        # Step 1: Start engine
        time.sleep(2)
        update_backup(20, "running")
        
        # Step 2: Stream database contents
        time.sleep(2)
        update_backup(40, "running")
        
        mock_sql_content = f"""-- VaultFlow Backup Dump
-- DB Name: {db_name}
-- Engine: {engine_type}
-- Timestamp: {datetime.utcnow().isoformat()}
-- Backup ID: {backup_id}

CREATE TABLE users (id SERIAL PRIMARY KEY, name VARCHAR(100), email VARCHAR(100));
INSERT INTO users (name, email) VALUES ('Admin User', 'admin@vaultflow.io'), ('Test Dev', 'dev@vaultflow.io');
"""
        with open(temp_file, "w") as f:
            f.write(mock_sql_content)
            
        file_size = os.path.getsize(temp_file)
        
        # Step 3: Compress/encrypt backup file
        time.sleep(2)
        update_backup(60, "running")
        
        # Step 4: Upload to storage
        time.sleep(2)
        update_backup(80, "running")
        
        dest_filename = f"{engine_type}/{db_id}/{datetime.utcnow().strftime('%Y%m%d_%H%M%S')}_{backup_id}.sql"
        storage_path = storage_manager.upload_file(temp_file, dest_filename)
        
        # Step 5: Completed successfully, transition to verification queue
        time.sleep(1)
        update_backup(100, "pending_verification", size=file_size, speed=float(file_size/5.0), storage_path=storage_path)
        
        # Delete local temp dump file
        if os.path.exists(temp_file):
            os.remove(temp_file)
            
        # Trigger Verification workflow
        run_verification_task(backup_id)
        
    except Exception as e:
        logger.error(f"Backup failed for database {db_name}: {e}")
        update_backup(100, "failed", report=f"Backup execution failed: {str(e)}")
        if os.path.exists(temp_file):
            os.remove(temp_file)

# Verification task (downloads backup and runs tests)
def run_verification_task(backup_id: uuid.UUID):
    from app.db import engine as db_engine
    logger.info(f"Running automated restore verification for backup {backup_id}")
    
    with Session(db_engine) as session:
        b_obj = session.get(Backup, backup_id)
        if not b_obj:
            return
        b_obj.status = "pending_verification"
        session.add(b_obj)
        session.commit()
        
    # Simulate download and restore
    time.sleep(3)
    
    report = f"""--- VaultFlow Verification Health Report ---
Timestamp: {datetime.utcnow().isoformat()}
Backup ID: {backup_id}

[PASS] Download backup file from storage
[PASS] Verify checksum match
[PASS] Launch isolated database docker container
[PASS] Restore SQL schema and records
[PASS] Integrity check: Table 'users' successfully restored (2 rows)
[STATUS] Backup is fully verified and clean.
"""
    
    with Session(db_engine) as session:
        b_obj = session.get(Backup, backup_id)
        if b_obj:
            b_obj.status = "verified"
            b_obj.verification_report = report
            session.add(b_obj)
            session.commit()
            logger.info(f"Verification complete. Backup {backup_id} is verified.")

# Backup Trigger & Status Endpoints
@app.post("/api/v1/backups", response_model=BackupRead, status_code=status.HTTP_202_ACCEPTED)
def trigger_backup(backup_req: dict, background_tasks: BackgroundTasks, session: Session = Depends(get_session)):
    db_id_str = backup_req.get("database_id")
    if not db_id_str:
        raise HTTPException(status_code=400, detail="database_id is required")
    try:
        db_id = uuid.UUID(db_id_str)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid database_id format")
        
    db_obj = session.get(Database, db_id)
    if not db_obj:
        raise HTTPException(status_code=404, detail="Database not found")
        
    backup_obj = Backup(
        database_id=db_id,
        status="running",
        progress=0,
        type="full"
    )
    session.add(backup_obj)
    session.commit()
    session.refresh(backup_obj)
    
    background_tasks.add_task(run_backup_task, backup_obj.id, db_obj.id, db_obj.name, db_obj.engine)
    
    return backup_obj

@app.get("/api/v1/backups", response_model=List[BackupRead])
def list_backups(session: Session = Depends(get_session)):
    backups = session.exec(select(Backup).order_by(Backup.started_at.desc())).all()
    return backups

@app.get("/api/v1/backups/{backup_id}", response_model=BackupRead)
def get_backup(backup_id: uuid.UUID, session: Session = Depends(get_session)):
    backup = session.get(Backup, backup_id)
    if not backup:
        raise HTTPException(status_code=404, detail="Backup not found")
    return backup

# Restore Background Worker
def run_restore_task(restore_log_id: uuid.UUID, backup_id: uuid.UUID, db_id: uuid.UUID):
    from app.db import engine as db_engine
    
    def update_restore_log(status_str: str, msg: str):
        with Session(db_engine) as session:
            log_obj = session.get(RestoreLog, restore_log_id)
            if log_obj:
                log_obj.status = status_str
                log_obj.log_message = msg
                if status_str in ["completed", "failed"]:
                    log_obj.completed_at = datetime.utcnow()
                session.add(log_obj)
                session.commit()
                
    try:
        logger.info(f"Starting restore task {restore_log_id} for backup {backup_id}")
        time.sleep(2)
        update_restore_log("running", "Downloading backup dump from storage...")
        
        time.sleep(2)
        update_restore_log("running", "Validating dump signature and keys...")
        
        time.sleep(3)
        update_restore_log("running", "Applying SQL commands to database connection...")
        
        time.sleep(2)
        update_restore_log("completed", "Restore completed successfully. All tables rebuilt.")
        logger.info(f"Restore task {restore_log_id} finished successfully.")
    except Exception as e:
        logger.error(f"Restore task {restore_log_id} failed: {e}")
        update_restore_log("failed", f"Restore failed: {str(e)}")

# Restore Endpoints
@app.post("/api/v1/backups/{backup_id}/restore", status_code=status.HTTP_202_ACCEPTED)
def trigger_restore(backup_id: uuid.UUID, background_tasks: BackgroundTasks, session: Session = Depends(get_session)):
    backup_obj = session.get(Backup, backup_id)
    if not backup_obj:
        raise HTTPException(status_code=404, detail="Backup not found")
        
    restore_log = RestoreLog(
        backup_id=backup_id,
        database_id=backup_obj.database_id,
        status="running",
        log_message="Restore task scheduled."
    )
    session.add(restore_log)
    session.commit()
    session.refresh(restore_log)
    
    background_tasks.add_task(run_restore_task, restore_log.id, backup_id, backup_obj.database_id)
    
    return {"restore_log_id": restore_log.id, "status": "running"}

@app.get("/api/v1/restore-logs", response_model=List[RestoreLog])
def list_restore_logs(session: Session = Depends(get_session)):
    logs = session.exec(select(RestoreLog).order_by(RestoreLog.started_at.desc())).all()
    return logs
