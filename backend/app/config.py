import os
from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    PROJECT_NAME: str = "VaultFlow API"
    
    # Metadata DB settings
    META_DB_USER: str = os.getenv("META_DB_USER", "vaultflow_user")
    META_DB_PASSWORD: str = os.getenv("META_DB_PASSWORD", "vaultflow_pass")
    META_DB_HOST: str = os.getenv("META_DB_HOST", "localhost")
    META_DB_PORT: str = os.getenv("META_DB_PORT", "5432")
    META_DB_NAME: str = os.getenv("META_DB_NAME", "vaultflow")
    
    DATABASE_URL: str = ""
    
    # Encryption key for db credentials
    ENCRYPTION_KEY: str = os.getenv("ENCRYPTION_KEY", "VaultFlowSecretKeyMustBe32Bytes123")
    
    # MinIO / Storage settings
    MINIO_ENDPOINT: str = os.getenv("MINIO_ENDPOINT", "localhost:9000")
    MINIO_ACCESS_KEY: str = os.getenv("MINIO_ACCESS_KEY", "minioadmin")
    MINIO_SECRET_KEY: str = os.getenv("MINIO_SECRET_KEY", "minioadmin")
    MINIO_SECURE: bool = os.getenv("MINIO_SECURE", "false").lower() == "true"
    MINIO_BUCKET_NAME: str = os.getenv("MINIO_BUCKET_NAME", "vaultflow-backups")
    
    # Local fallback storage directory
    LOCAL_STORAGE_DIR: str = os.getenv("LOCAL_STORAGE_DIR", "/Users/smartflowtechnologies/projects/VaultFlow/local_backups")

    def get_database_url(self) -> str:
        # If explicitly set, use it
        if self.DATABASE_URL:
            return self.DATABASE_URL
        # Try connection URL for Postgres
        return f"postgresql://{self.META_DB_USER}:{self.META_DB_PASSWORD}@{self.META_DB_HOST}:{self.META_DB_PORT}/{self.META_DB_NAME}"

    class Config:
        case_sensitive = True

settings = Settings()
