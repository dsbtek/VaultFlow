import logging
from sqlmodel import SQLModel, create_engine, Session
from app.config import settings

logger = logging.getLogger("vaultflow.db")
logging.basicConfig(level=logging.INFO)

# Build engine with fallback to SQLite
db_url = settings.get_database_url()
engine = None

try:
    logger.info(f"Attempting to connect to PostgreSQL metadata database at {settings.META_DB_HOST}:{settings.META_DB_PORT}...")
    # Add a short timeout (e.g. 5 seconds) to prevent hanging if DB isn't running
    engine = create_engine(
        db_url,
        connect_args={"connect_timeout": 5}
    )
    # Test connection
    with engine.connect() as conn:
        logger.info("Successfully connected to PostgreSQL metadata database.")
except Exception as e:
    logger.warning(f"Could not connect to PostgreSQL metadata database ({e}). Falling back to local SQLite database.")
    # SQLite fallback
    sqlite_url = "sqlite:///vaultflow.db"
    engine = create_engine(
        sqlite_url,
        connect_args={"check_same_thread": False}
    )

def init_db():
    SQLModel.metadata.create_all(engine)
    logger.info("Database schemas initialized.")

def get_session():
    with Session(engine) as session:
        yield session
