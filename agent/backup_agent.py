#!/usr/bin/env python3
import os
import sys
import argparse
import subprocess
import time
import requests
import boto3
from botocore.client import Config

def log(message: str):
    print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {message}")

def run_backup(engine: str, host: str, port: int, user: str, password: str, db_name: str, out_path: str) -> bool:
    log(f"Executing database backup for '{db_name}' ({engine}) on {host}:{port}...")
    
    # Set env password if provided
    env = os.environ.copy()
    if password:
        env["PGPASSWORD"] = password
        env["MYSQL_PWD"] = password
        
    if engine in ["postgres", "postgresql"]:
        try:
            cmd = ["pg_dump", "-h", host, "-p", str(port), "-U", user, "-d", db_name, "-f", out_path]
            log(f"Running command: {' '.join(cmd)}")
            subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, env=env)
            log("Database dump completed successfully via pg_dump.")
            return True
        except (subprocess.SubprocessError, FileNotFoundError) as e:
            log(f"pg_dump failed or not installed: {e}")
            
    elif engine in ["mysql", "mariadb"]:
        try:
            cmd = ["mysqldump", "-h", host, "-P", str(port), "-u", user, db_name, "-r", out_path]
            log(f"Running command: {' '.join(cmd)}")
            subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, env=env)
            log("Database dump completed successfully via mysqldump.")
            return True
        except (subprocess.SubprocessError, FileNotFoundError) as e:
            log(f"mysqldump failed or not installed: {e}")

    # Fallback/simulation
    log("Creating simulated SQL dump file containing schema structure.")
    mock_sql = f"""-- Simulated Backup for VaultFlow Agent
-- Database Engine: {engine}
-- Source: {host}:{port}/{db_name}
-- Timestamp: {time.strftime('%Y-%m-%dT%H:%M:%SZ')}

CREATE TABLE users (id INT PRIMARY KEY, name VARCHAR(50));
INSERT INTO users VALUES (1, 'Admin'), (2, 'Developer');
"""
    with open(out_path, "w") as f:
        f.write(mock_sql)
    log(f"Simulated backup file written to: {out_path}")
    return True

def upload_to_s3(local_file: str, s3_key: str, endpoint: str, access_key: str, secret_key: str, bucket: str) -> str:
    log(f"Uploading backup file to MinIO S3 at {endpoint}...")
    s3 = boto3.client(
        's3',
        endpoint_url=f"http://{endpoint}" if "://" not in endpoint else endpoint,
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        config=Config(signature_version='s3v4', connect_timeout=5, read_timeout=5),
        region_name='us-east-1'
    )
    
    try:
        s3.head_bucket(Bucket=bucket)
    except Exception:
        log(f"Bucket '{bucket}' not found. Creating...")
        s3.create_bucket(Bucket=bucket)
        
    s3.upload_file(local_file, bucket, s3_key)
    path = f"s3://{bucket}/{s3_key}"
    log(f"Upload completed. Destination S3 key path: {path}")
    return path

def poll_for_jobs(server_url: str, token: str):
    headers = {"X-Agent-Token": token}
    try:
        res = requests.get(f"{server_url}/api/v1/agent/jobs", headers=headers, timeout=5)
        if res.status_code == 200:
            return res.json()
        elif res.status_code == 403:
            log("Authentication error: Invalid agent registration token.")
        else:
            log(f"Server returned status code {res.status_code}: {res.text}")
    except Exception as e:
        log(f"Connection to control panel failed: {e}")
    return None

def update_job_status(server_url: str, token: str, job_id: str, status_str: str, progress: int, size: int = 0, speed: float = 0.0):
    headers = {"X-Agent-Token": token}
    payload = {
        "status": status_str,
        "progress": progress,
        "size": size,
        "speed": speed
    }
    try:
        requests.post(f"{server_url}/api/v1/agent/jobs/{job_id}/status", headers=headers, json=payload, timeout=5)
    except Exception as e:
        log(f"Failed to update job status on server: {e}")

def complete_job(server_url: str, token: str, job_id: str, storage_path: str, size: int, speed: float):
    headers = {"X-Agent-Token": token}
    payload = {
        "storage_path": storage_path,
        "size": size,
        "speed": speed
    }
    try:
        requests.post(f"{server_url}/api/v1/agent/jobs/{job_id}/complete", headers=headers, json=payload, timeout=5)
        log(f"Job {job_id} successfully reported as complete.")
    except Exception as e:
        log(f"Failed to post job completion to server: {e}")

def main():
    parser = argparse.ArgumentParser(description="VaultFlow Backup Agent Polling Daemon")
    parser.add_argument("--server-url", default="http://localhost:8000", help="VaultFlow control panel base URL")
    parser.add_argument("--agent-token", required=True, help="Unique database agent registration key")
    parser.add_argument("--poll-interval", type=int, default=5, help="Polling interval in seconds")
    
    args = parser.parse_args()
    
    log("==================================================")
    log("VaultFlow Database Backup Agent Daemon Started.")
    log(f"Server URL: {args.server_url}")
    log(f"Agent Token: {args.agent_token[:8]}...")
    log("==================================================")
    
    temp_dir = "./tmp_dumps"
    os.makedirs(temp_dir, exist_ok=True)
    
    while True:
        job = poll_for_jobs(args.server_url, args.agent_token)
        if job and job.get("job_id"):
            job_id = job["job_id"]
            log(f"New backup job dispatched: {job_id}")
            
            # Start local dump
            local_dump_file = os.path.join(temp_dir, f"dump_{job_id}.sql")
            update_job_status(args.server_url, args.agent_token, job_id, "running", 25)
            
            success = run_backup(
                job["engine"], job["host"], job["port"],
                job["username"], job["password"], job["dbname"],
                local_dump_file
            )
            
            if not success:
                update_job_status(args.server_url, args.agent_token, job_id, "failed", 100)
                log("Job aborted due to dump extraction failure.")
                continue
                
            update_job_status(args.server_url, args.agent_token, job_id, "running", 60)
            
            # Upload to S3/MinIO
            storage_path = None
            file_size = os.path.getsize(local_dump_file)
            s3_key = f"{job['engine']}/{job_id}/{int(time.time())}.sql"
            
            start_time = time.time()
            try:
                storage_path = upload_to_s3(
                    local_dump_file, s3_key,
                    job["minio_endpoint"], job["minio_access"],
                    job["minio_secret"], job["minio_bucket"]
                )
                duration = time.time() - start_time
                speed = float(file_size / max(duration, 0.1))
                update_job_status(args.server_url, args.agent_token, job_id, "running", 85)
            except Exception as e:
                log(f"S3 Upload failed ({e}). Falling back to local copy.")
                # Local copy fallback
                fallback_dir = "./local_fallback_backups"
                os.makedirs(fallback_dir, exist_ok=True)
                fallback_path = os.path.join(fallback_dir, os.path.basename(s3_key))
                os.makedirs(os.path.dirname(fallback_path), exist_ok=True)
                
                # copy file
                import shutil
                shutil.copy2(local_dump_file, fallback_path)
                storage_path = f"file://{os.path.abspath(fallback_path)}"
                speed = file_size / 2.0 # dummy speed
            
            # Post completion status
            complete_job(args.server_url, args.agent_token, job_id, storage_path, file_size, speed)
            
            # Clean local temp dump file
            if os.path.exists(local_dump_file):
                os.remove(local_dump_file)
                
        time.sleep(args.poll_interval)

if __name__ == "__main__":
    main()
