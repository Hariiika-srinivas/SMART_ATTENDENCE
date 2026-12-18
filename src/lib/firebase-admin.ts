import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const configPath = [
  path.resolve(__dirname, '../../firebase-applet-config.json'),
  path.resolve(process.cwd(), 'firebase-applet-config.json'),
].find((p) => fs.existsSync(p));
if (!configPath) {
  throw new Error('firebase-applet-config.json not found.');
}
const firebaseConfig = JSON.parse(
  fs.readFileSync(configPath, 'utf8'),
) as { projectId: string };

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: firebaseConfig.projectId,
    });

export const adminAuth = getAuth(adminApp);
