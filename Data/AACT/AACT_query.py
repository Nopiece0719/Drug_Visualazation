import os
import psycopg2
import pandas as pd

conn = psycopg2.connect(
    host="aact-db.ctti-clinicaltrials.org",
    dbname="aact",
    user="qianziqing",
    password="Xxz020610",
    port="5432",
    sslmode="require"      # ✅ 关键一行
)

print("✅ Connection successful!")

query = """
SELECT table_name
FROM information_schema.tables
WHERE table_schema='ctgov';
"""
df_tables = pd.read_sql(query, conn)
table_columns_list = []

for table in df_tables['table_name']:
    query_cols = f"""
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'ctgov'
    AND table_name = '{table}';
    """
    df_cols = pd.read_sql(query_cols, conn)
    for col in df_cols['column_name']:
        table_columns_list.append([table, col])

# 使用相对路径，基于脚本所在目录
data_path = os.path.dirname(os.path.abspath(__file__))

df_table_columns = pd.DataFrame(table_columns_list, columns=['table_name', 'column_name'])

# ✅ 5. 导出为 CSV
df_table_columns.to_csv(f"{data_path}/aact_table_structure.csv", index=False)

print(f"✅ 已成功导出 {len(df_tables)} 张表的字段信息，共 {len(df_table_columns)} 行。")

table_column_counts = df_table_columns.groupby('table_name').size().reset_index(name='column_count')
table_column_counts.to_csv(f"{data_path}/aact_table_column_counts.csv", index=False)