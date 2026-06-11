from typing import Optional, List
from datetime import datetime
import uuid
from sqlmodel import Field, SQLModel, Relationship

class DatabaseBase(SQLModel):
    name: str = Field(index=True)
    engine: str  # "mysql", "postgres", "mariadb", "mongodb"
    host: str
    port: int
    username: str
    status: str = Field(default="active")  # "active", "inactive"
    backup_schedule: str = Field(default="manual")  # "manual", "every_minute", "hourly", "daily", "weekly" or custom cron
    agent_token: Optional[str] = Field(default=None)
    agent_status: str = Field(default="offline")
    last_seen: Optional[datetime] = None



class Database(DatabaseBase, table=True):
    id: Optional[uuid.UUID] = Field(default_factory=uuid.uuid4, primary_key=True, index=True, nullable=False)
    encrypted_password: str
    created_at: datetime = Field(default_factory=datetime.utcnow)
    
    backups: List["Backup"] = Relationship(back_populates="database")

class DatabaseCreate(DatabaseBase):
    password: str

class DatabaseRead(DatabaseBase):
    id: uuid.UUID
    created_at: datetime

class BackupBase(SQLModel):
    database_id: uuid.UUID = Field(foreign_key="database.id")
    status: str = Field(default="running")  # "running", "completed", "failed", "verified", "failed_verification", "pending_verification"
    size: Optional[int] = Field(default=0)  # size in bytes
    started_at: datetime = Field(default_factory=datetime.utcnow)
    completed_at: Optional[datetime] = None
    storage_path: Optional[str] = None
    type: str = Field(default="full")  # "full", "incremental"
    progress: int = Field(default=0)  # percentage 0-100
    speed: Optional[float] = Field(default=0.0)  # bytes/second
    compression_ratio: Optional[float] = Field(default=1.0)
    verification_report: Optional[str] = None

class Backup(BackupBase, table=True):
    id: Optional[uuid.UUID] = Field(default_factory=uuid.uuid4, primary_key=True, index=True, nullable=False)
    database: Optional[Database] = Relationship(back_populates="backups")
    restore_logs: List["RestoreLog"] = Relationship(back_populates="backup")

class BackupRead(BackupBase):
    id: uuid.UUID

class RestoreLogBase(SQLModel):
    backup_id: uuid.UUID = Field(foreign_key="backup.id")
    database_id: uuid.UUID = Field(foreign_key="database.id")
    status: str = Field(default="running")  # "running", "completed", "failed"
    started_at: datetime = Field(default_factory=datetime.utcnow)
    completed_at: Optional[datetime] = None
    log_message: Optional[str] = None

class RestoreLog(RestoreLogBase, table=True):
    id: Optional[uuid.UUID] = Field(default_factory=uuid.uuid4, primary_key=True, index=True, nullable=False)
    backup: Optional[Backup] = Relationship(back_populates="restore_logs")
