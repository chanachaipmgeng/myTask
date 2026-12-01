import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, AppConfig, loadEnv, readConfig } from '../config';
import { Db } from './db.service';

@Global()
@Module({
  providers: [
    {
      provide: APP_CONFIG,
      // Read when the app is created (not at import), so worker.ts can force APP_ROLE first.
      useFactory: (): AppConfig => {
        loadEnv();
        return readConfig();
      },
    },
    Db,
  ],
  exports: [APP_CONFIG, Db],
})
export class DbModule {}
