import os
import snowflake.connector

conn = snowflake.connector.connect(connection_name=os.getenv("SNOWFLAKE_CONNECTION_NAME") or "aws-east1")
cursor = conn.cursor()

cursor.execute("USE ROLE ACCOUNTADMIN")

with open("/Users/punshah/projects/idr_demo/backend/sql/sp_ai_evaluate_candidates_batched.sql", "r") as f:
    sql = f.read()

cursor.execute(sql)
print("SP created successfully!")

cursor.close()
conn.close()
