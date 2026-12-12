import mongoose from "mongoose";
import { env } from "../config/env.js";

/**
 * Connect to MongoDB / MongoDB Atlas using Mongoose.
 */
export async function connectDB() {
  mongoose.set("strictQuery", true);
  await mongoose.connect(env.MONGODB_URI);
  console.log(`Connected to MongoDB: ${mongoose.connection.name}`);
}
