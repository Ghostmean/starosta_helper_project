import 'reflect-metadata';
import { config } from 'dotenv';
import { basename, dirname, isAbsolute, resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';

const workingDirectory = process.cwd();
const projectDirectory =
  basename(workingDirectory).toLowerCase() === 'backend'
    ? resolve(workingDirectory, '..')
    : workingDirectory;
const envFile = process.env.ENV_FILE ?? resolve(projectDirectory, '.env');
config({ path: envFile });

for (const variable of ['SCHEDULE_XLS_PATH', 'FRONTEND_DIST']) {
  const configuredPath = process.env[variable]?.trim();
  if (configuredPath && !isAbsolute(configuredPath)) {
    process.env[variable] = resolve(dirname(envFile), configuredPath);
  }
}

async function bootstrap(): Promise<void> {
  const { AppModule } = await import('./app.module');
  const app = await NestFactory.create(AppModule);
  const port = Number(process.env.PORT ?? 8000);
  await app.listen(port, '0.0.0.0');
}

void bootstrap();
