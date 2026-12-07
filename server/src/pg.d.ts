declare module 'pg' {
  export class Pool {
    constructor(config?: { connectionString?: string });
    query(text: string, params?: unknown[]): Promise<{ rows: Array<Record<string, any>> }>;
  }
}
