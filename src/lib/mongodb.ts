import { MongoClient, Db } from 'mongodb';

const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB_NAME || 'license_lookup';

if (!uri) {
  throw new Error('Missing MONGODB_URI environment variable');
}
const connectionUri: string = uri;

declare global {
  // eslint-disable-next-line no-var
  var mongoClientPromise: Promise<MongoClient> | undefined;
}

function getClientPromise() {
  if (!global.mongoClientPromise) {
    global.mongoClientPromise = new MongoClient(connectionUri).connect();
  }
  return global.mongoClientPromise;
}

export async function getDb(): Promise<Db> {
  return (await getClientPromise()).db(dbName);
}
