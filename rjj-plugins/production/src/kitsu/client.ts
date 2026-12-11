/**
 * A small client for Kitsu's API (Zou), covering what Send to Kitsu needs.
 *
 * Requests go through core's platformFetch: in the desktop app that is the
 * native HTTP layer, so a self-hosted Kitsu on localhost is reachable without
 * the browser's cross-origin rules. The password is used once to log in and
 * never kept; the access token lives in memory for this session only.
 */
import { platformFetch } from '@core/services/platform';

export class KitsuError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

export interface KitsuProject { id: string; name: string; task_types: string[]; task_statuses: string[]; asset_types: string[] }
export interface KitsuTaskType { id: string; name: string; for_entity: string; priority: number | null }
export interface KitsuTaskStatus { id: string; name: string; short_name: string; is_done: boolean }
export interface KitsuEntity { id: string; name: string; description: string | null; entity_type_id: string }
export interface KitsuTask { id: string; task_type_id: string; task_status_id: string }

/** "localhost:8012", "http://host:8012/", "http://host/api" → "http://host:8012/api". */
export function apiRoot(url: string): string {
  let u = url.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  return /\/api$/i.test(u) ? u : `${u}/api`;
}

/** The Kitsu web app's address, for opening a page in the browser. */
export const webRoot = (url: string) => apiRoot(url).replace(/\/api$/i, '');

export class KitsuClient {
  private token: string | null = null;
  constructor(readonly url: string, private readonly fetcher: typeof platformFetch = platformFetch) {}

  get connected() { return this.token !== null; }

  async login(email: string, password: string): Promise<void> {
    const res = await this.call<{ access_token?: string; login?: boolean }>('POST', '/auth/login', { email, password }, false);
    if (!res.access_token) throw new KitsuError('Kitsu did not accept that email and password.');
    this.token = res.access_token;
  }

  async call<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
    let res: Response;
    try {
      res = await this.fetcher(`${apiRoot(this.url)}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(auth && this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      throw new KitsuError(`Could not reach Kitsu at ${webRoot(this.url)}. Is Docker Desktop running? (${(err as Error).message ?? err})`);
    }
    const text = await res.text();
    if (!res.ok) {
      if (res.status === 401 || res.status === 422) {
        this.token = auth ? null : this.token;
        throw new KitsuError(path === '/auth/login' ? 'Kitsu did not accept that email and password.' : 'The Kitsu session ended. Log in again.', res.status);
      }
      let message = text.slice(0, 200);
      try { message = JSON.parse(text).message ?? message; } catch { /* plain text */ }
      throw new KitsuError(`Kitsu answered ${res.status} for ${path}: ${message}`, res.status);
    }
    try { return JSON.parse(text) as T; } catch { throw new KitsuError(`Kitsu sent something unexpected for ${path}.`); }
  }

  projects = () => this.call<KitsuProject[]>('GET', '/data/projects/open');
  taskTypes = () => this.call<KitsuTaskType[]>('GET', '/data/task-types');
  taskStatuses = () => this.call<KitsuTaskStatus[]>('GET', '/data/task-status');
  assetTypes = () => this.call<Array<{ id: string; name: string }>>('GET', '/data/asset-types');
  assets = (projectId: string) => this.call<KitsuEntity[]>('GET', `/data/projects/${projectId}/assets`);
  sequences = (projectId: string) => this.call<KitsuEntity[]>('GET', `/data/projects/${projectId}/sequences`);

  newAsset = (projectId: string, typeId: string, name: string, description: string) =>
    this.call<KitsuEntity>('POST', `/data/projects/${projectId}/asset-types/${typeId}/assets/new`, { name, description });
  newSequence = (projectId: string, name: string, description: string) =>
    this.call<KitsuEntity>('POST', `/data/projects/${projectId}/sequences`, { name, description });
  updateEntity = (id: string, fields: { name?: string; description?: string }) =>
    this.call<KitsuEntity>('PUT', `/data/entities/${id}`, fields);
  createAssetTasks = (projectId: string, taskTypeId: string, assetIds: string[]) =>
    this.call<KitsuTask[]>('POST', `/actions/projects/${projectId}/task-types/${taskTypeId}/assets/create-tasks`, assetIds);
  assetTasks = (assetId: string) => this.call<KitsuTask[]>('GET', `/data/assets/${assetId}/tasks`);
  setTaskStatus = (taskId: string, statusId: string, comment: string) =>
    this.call<unknown>('POST', `/actions/tasks/${taskId}/comment`, { task_status_id: statusId, comment });
}
