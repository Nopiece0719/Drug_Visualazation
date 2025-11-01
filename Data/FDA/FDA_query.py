import os
import pandas as pd

# ✅ 你的 FDA 数据文件夹路径
fda_folder = "/Users/qianziqing/Desktop/SciOfSci_code_test/Data_loader/FDA"

# 用来存储所有表字段结构
table_structures = []
# 用来存储列数统计
table_column_counts = []

# 遍历文件夹下所有 .txt 文件
for filename in os.listdir(fda_folder):
    if filename.endswith(".txt"):
        table_name = os.path.splitext(filename)[0]
        file_path = os.path.join(fda_folder, filename)
        
        try:
            # 读取文件，FDA 官方 txt 用的是 tab 分隔
            df = pd.read_csv(file_path, sep="\t", low_memory=False, nrows=5)  # 只读几行防止过大
            columns = df.columns.tolist()

            # 记录表结构
            for col in columns:
                table_structures.append({"table_name": table_name, "column_name": col})
            
            # 记录列数
            table_column_counts.append({"table_name": table_name, "column_count": len(columns)})
        
        except Exception as e:
            print(f"❌ 读取 {filename} 出错: {e}")

# 转为 DataFrame
df_structure = pd.DataFrame(table_structures)
df_col_counts = pd.DataFrame(table_column_counts)

# 保存为 CSV
df_structure.to_csv(os.path.join(fda_folder, "fda_table_structures.csv"), index=False)
df_col_counts.to_csv(os.path.join(fda_folder, "fda_table_column_counts.csv"), index=False)

print("✅ 已保存：")
print(" - fda_table_structures.csv")
print(" - fda_table_column_counts.csv")
