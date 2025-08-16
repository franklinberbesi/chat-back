// config.js
import dotenv from 'dotenv';
dotenv.config();

export const config = {
  port: process.env.PORT ?? 4000,
  secretToken: process.env.SECRET_TOKEN,
};