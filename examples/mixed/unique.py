import json,time,sys
with open("records.json") as f:
    data=json.load(f)
if "--wait" in sys.argv:
    input()
by_id={row["id"]:row["amount"] for row in data}
valid=len(by_id)==len(data) and min(by_id)>0
print(json.dumps(dict(cpuMs=time.process_time_ns()/1e6,unique=len(by_id))))
sys.exit(0 if valid else 7)
