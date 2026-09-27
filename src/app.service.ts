import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  getHealth() {
    return {
      status: 'ok',
      service: 'backend-estudiantes',
      timestamp: new Date().toISOString(),
    };
  }
}
