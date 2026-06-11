import os
import shutil
import logging
import boto3
from botocore.client import Config
from app.config import settings

logger = logging.getLogger("vaultflow.storage")

class StorageManager:
    def __init__(self):
        self.use_s3 = False
        self.s3_client = None
        
        # Initialize MinIO / S3 client
        try:
            logger.info(f"Attempting to connect to MinIO storage at {settings.MINIO_ENDPOINT}...")
            # Use short timeout to avoid blocking
            self.s3_client = boto3.client(
                's3',
                endpoint_url=f"http://{settings.MINIO_ENDPOINT}" if "://" not in settings.MINIO_ENDPOINT else settings.MINIO_ENDPOINT,
                aws_access_key_id=settings.MINIO_ACCESS_KEY,
                aws_secret_access_key=settings.MINIO_SECRET_KEY,
                config=Config(signature_version='s3v4', connect_timeout=5, read_timeout=5),
                region_name='us-east-1' # dummy region for MinIO
            )
            # Check bucket, create if not exists
            try:
                self.s3_client.head_bucket(Bucket=settings.MINIO_BUCKET_NAME)
                logger.info(f"MinIO bucket '{settings.MINIO_BUCKET_NAME}' exists.")
            except Exception:
                logger.info(f"MinIO bucket '{settings.MINIO_BUCKET_NAME}' does not exist. Attempting to create...")
                self.s3_client.create_bucket(Bucket=settings.MINIO_BUCKET_NAME)
                logger.info(f"MinIO bucket '{settings.MINIO_BUCKET_NAME}' created successfully.")
            self.use_s3 = True
            logger.info("Successfully configured MinIO storage.")
        except Exception as e:
            logger.warning(f"Could not connect to MinIO ({e}). Falling back to local filesystem storage.")
            # Ensure local storage dir exists
            os.makedirs(settings.LOCAL_STORAGE_DIR, exist_ok=True)
            self.use_s3 = False

    def upload_file(self, local_path: str, destination_name: str) -> str:
        """
        Uploads a local backup file to MinIO S3 or local fallback storage.
        Returns the storage path (e.g. s3://... or file://...)
        """
        if self.use_s3 and self.s3_client:
            try:
                logger.info(f"Uploading {local_path} to MinIO bucket {settings.MINIO_BUCKET_NAME} as {destination_name}...")
                self.s3_client.upload_file(local_path, settings.MINIO_BUCKET_NAME, destination_name)
                storage_path = f"s3://{settings.MINIO_BUCKET_NAME}/{destination_name}"
                logger.info(f"Successfully uploaded to S3: {storage_path}")
                return storage_path
            except Exception as e:
                logger.error(f"S3 upload failed ({e}). Falling back to local copy.")
                # fall through to local
        
        # Local copy fallback
        dest_path = os.path.join(settings.LOCAL_STORAGE_DIR, destination_name)
        os.makedirs(os.path.dirname(dest_path), exist_ok=True)
        shutil.copy2(local_path, dest_path)
        storage_path = f"file://{dest_path}"
        logger.info(f"Successfully saved locally: {storage_path}")
        return storage_path

    def download_file(self, storage_path: str, local_dest: str):
        """
        Downloads a backup file from storage (MinIO or local) to local destination path.
        """
        if storage_path.startswith("s3://"):
            if not self.s3_client:
                raise Exception("S3 client is not initialized but S3 storage path was requested.")
            # parse bucket and key
            parts = storage_path[5:].split('/', 1)
            bucket = parts[0]
            key = parts[1]
            self.s3_client.download_file(bucket, key, local_dest)
        elif storage_path.startswith("file://"):
            local_src = storage_path[7:]
            shutil.copy2(local_src, local_dest)
        else:
            # assumed plain local path
            shutil.copy2(storage_path, local_dest)

storage_manager = StorageManager()
