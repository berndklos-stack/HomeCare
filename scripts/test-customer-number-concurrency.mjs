import { execFileSync, spawn } from "node:child_process";
import assert from "node:assert/strict";
import { basename, isAbsolute, join } from "node:path";
import { existsSync } from "node:fs";

// Called only by test-operations-database.mjs with its freshly created socket.
// No DATABASE_URL, environment credentials, linked Supabase or remote host.
const socket = process.argv[2];
if (!socket || !isAbsolute(socket) || !basename(socket).startsWith("workcore-operations-test-") || !existsSync(join(socket, "data", "PG_VERSION"))) throw Error("DISPOSABLE_CLUSTER_REQUIRED");
const args = ["-X", "-h", socket, "-p", "55437", "-U", "postgres", "-d", "workcore_operations_test", "-v", "ON_ERROR_STOP=1", "-Atq"];
const tenant = "ca000000-0000-0000-0000-000000000003";
const query = sql => execFileSync("psql", [...args, "-c", sql], { encoding: "utf8" }).trim();
assert.equal(query("select current_database()"), "workcore_operations_test");
query(`insert into public.homecare_tenants(id,slug,name) values('${tenant}','integrity-concurrency','Concurrency fixture')`);
const mutation = (id, suffix, name, phone) =>
  `select public.homecare_apply_customer_mutation('ca200000-0000-0000-0000-00000000000${suffix}','customer','${id}','create','${id}','${tenant}','${JSON.stringify({name,identityPhone:phone,personalNumber:"011"})}'::jsonb,null)`;
const child = sql => new Promise((resolve, reject) => {
  const process = spawn("psql", [...args, "-c", sql], { stdio: ["ignore","pipe","pipe"] });
  let out = "", error = "";
  process.stdout.on("data", value => out += value);
  process.stderr.on("data", value => error += value);
  process.on("error", reject);
  process.on("close", code => code === 0 ? resolve(JSON.parse(out.trim())) : reject(new Error(error)));
});
const [a,b] = await Promise.all([
  child(`begin; ${mutation("PAR-A",1,"Parallel A","")}; commit;`),
  child(`begin; ${mutation("PAR-B",2,"Parallel B","")}; commit;`),
]);
assert.deepEqual([a.record.personal_number,b.record.personal_number].sort(),["001","002"]);
const [c,d] = await Promise.all([
  child(mutation("PAR-C",3,"Parallel C","+46 70 111 2233")),
  child(mutation("PAR-D",4,"Parallel D","0701112233")),
]);
assert.deepEqual([c.status,d.status].sort(),["conflict","synced"]);
assert.equal((c.status === "conflict" ? c : d).error,"CUSTOMER_DUPLICATE_REVIEW");
console.log("Customer concurrency passed: separate numbers, one duplicate review.");
