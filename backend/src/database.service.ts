import {
  Injectable,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createPool, Pool } from 'mysql2/promise';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private pool?: Pool;

  getPool(): Pool {
    if (this.pool) return this.pool;

    const host = process.env.DB_HOST?.trim();
    const user = process.env.DB_USER?.trim();
    const database = process.env.DB_NAME?.trim();
    const password = process.env.DB_PASSWORD;
    if (!host || !user || !database || !password?.trim()) {
      throw new ServiceUnavailableException(
        'Регистрация пока недоступна: настройте подключение к базе данных.',
      );
    }

    const port = Number(process.env.DB_PORT ?? 3306);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new ServiceUnavailableException('Некорректно настроен порт базы данных.');
    }

    this.pool = createPool({
      host,
      port,
      user,
      password,
      database,
      waitForConnections: true,
      connectionLimit: 10,
      timezone: 'Z',
      supportBigNumbers: true,
      bigNumberStrings: true,
    });
    return this.pool;
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }
}
