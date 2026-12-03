import mongoose from 'mongoose';
import { initModels } from '../models/index.js';

/** Connects Mongoose and makes sure every collection's indexes (unique email, TTL, ...) exist. */
export async function connectDatabase(uri: string) {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  await initModels();
  return mongoose.connection;
}

export function disconnectDatabase() {
  return mongoose.disconnect();
}

export const isDatabaseConnected = () => mongoose.connection.readyState === mongoose.ConnectionStates.connected;
