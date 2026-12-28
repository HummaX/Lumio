import { adminApi } from './adminApi';
import { authApi } from './authApi';
import { driveApi } from './driveApi';
import { mediaApi } from './mediaApi';

export const api = {
  ...authApi,
  ...mediaApi,
  ...driveApi,
  ...adminApi,
};
