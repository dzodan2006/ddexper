/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Owner Portal database client backed strictly by authenticated server proxy routes (/api/baza/query).
// No Supabase Secret Key or Service Role Key is ever embedded or sent to the browser.

const envUrl =
  (import.meta as any).env?.NEXT_PUBLIC_SUPABASE_URL ||
  (import.meta as any).env?.VITE_SUPABASE_URL ||
  (typeof process !== 'undefined' ? process.env?.NEXT_PUBLIC_SUPABASE_URL : '') ||
  '';

export const DEFAULT_SUPABASE_URL = envUrl && envUrl.trim() !== '' ? envUrl.trim() : '';

// In-memory owner session token (populated by OwnerPortal upon login / verification)
let ownerAuthToken: string | null = null;

export function setOwnerAuthToken(token: string | null) {
  ownerAuthToken = token;
}

export function getOwnerAuthToken(): string | null {
  if (ownerAuthToken) return ownerAuthToken;
  try {
    return localStorage.getItem('dddesign_owner_token') || sessionStorage.getItem('dddesign_owner_token');
  } catch {
    return null;
  }
}

export function getOwnerAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = getOwnerAuthToken();
  return token
    ? { ...extra, Authorization: `Bearer ${token}` }
    : { ...extra };
}

export interface ServerSupabaseStatus {
  configured: boolean;
  url: string;
  keyMode: 'secret' | 'service_role' | 'publishable' | 'anon' | 'none';
  hasPrivilegedKey: boolean;
  hasPublishableKey: boolean;
  hasLegacyAnonKey: boolean;
}

export async function fetchServerSupabaseStatus(): Promise<ServerSupabaseStatus | null> {
  try {
    const res = await fetch('/api/baza/status', {
      method: 'GET',
      headers: getOwnerAuthHeaders()
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data.success) return null;
    return {
      configured: Boolean(data.configured),
      url: data.url || '',
      keyMode: data.keyMode || 'none',
      hasPrivilegedKey: Boolean(data.hasPrivilegedKey),
      hasPublishableKey: Boolean(data.hasPublishableKey),
      hasLegacyAnonKey: Boolean(data.hasLegacyAnonKey)
    };
  } catch {
    return null;
  }
}

type QueryFilter =
  | { op: 'or'; value: string }
  | { op: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'like' | 'ilike' | 'is' | 'in'; column: string; value: any };

type QueryOrder = { column: string; ascending: boolean };

class ProxyQueryBuilder implements PromiseLike<{ data: any; error: any }> {
  private table: string;
  private action: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private selectColumns: string | undefined;
  private payload: any;
  private filters: QueryFilter[] = [];
  private orders: QueryOrder[] = [];
  private limitCount: number | undefined;
  private rangeSpec: [number, number] | undefined;
  private singleMode: 'single' | 'maybeSingle' | undefined;
  private executionPromise: Promise<{ data: any; error: any }> | null = null;

  constructor(table: string) {
    this.table = table;
  }

  select(columns = '*') {
    if (this.action === 'select') {
      this.selectColumns = columns;
    } else {
      this.selectColumns = columns;
    }
    return this;
  }

  insert(values: any) {
    this.action = 'insert';
    this.payload = values;
    return this;
  }

  upsert(values: any) {
    this.action = 'upsert';
    this.payload = values;
    return this;
  }

  update(values: any) {
    this.action = 'update';
    this.payload = values;
    return this;
  }

  delete() {
    this.action = 'delete';
    return this;
  }

  eq(column: string, value: any) {
    this.filters.push({ op: 'eq', column, value });
    return this;
  }

  neq(column: string, value: any) {
    this.filters.push({ op: 'neq', column, value });
    return this;
  }

  gt(column: string, value: any) {
    this.filters.push({ op: 'gt', column, value });
    return this;
  }

  gte(column: string, value: any) {
    this.filters.push({ op: 'gte', column, value });
    return this;
  }

  lt(column: string, value: any) {
    this.filters.push({ op: 'lt', column, value });
    return this;
  }

  lte(column: string, value: any) {
    this.filters.push({ op: 'lte', column, value });
    return this;
  }

  like(column: string, value: string) {
    this.filters.push({ op: 'like', column, value });
    return this;
  }

  ilike(column: string, value: string) {
    this.filters.push({ op: 'ilike', column, value });
    return this;
  }

  is(column: string, value: any) {
    this.filters.push({ op: 'is', column, value });
    return this;
  }

  in(column: string, values: any[]) {
    this.filters.push({ op: 'in', column, value: values });
    return this;
  }

  or(expr: string) {
    this.filters.push({ op: 'or', value: expr });
    return this;
  }

  order(column: string, options?: { ascending?: boolean }) {
    this.orders.push({ column, ascending: options?.ascending !== false });
    return this;
  }

  limit(count: number) {
    this.limitCount = count;
    return this;
  }

  range(from: number, to: number) {
    this.rangeSpec = [from, to];
    return this;
  }

  single() {
    this.singleMode = 'single';
    return this;
  }

  maybeSingle() {
    this.singleMode = 'maybeSingle';
    return this;
  }

  private execute(): Promise<{ data: any; error: any }> {
    if (!this.executionPromise) {
      this.executionPromise = (async () => {
        try {
          const res = await fetch('/api/baza/query', {
            method: 'POST',
            headers: getOwnerAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              table: this.table,
              action: this.action,
              selectColumns: this.selectColumns,
              payload: this.payload,
              filters: this.filters,
              orders: this.orders,
              limitCount: this.limitCount,
              rangeSpec: this.rangeSpec,
              singleMode: this.singleMode
            })
          });

          const json = await res.json().catch(() => ({
            data: null,
            error: { message: `HTTP ${res.status} greška pri komunikaciji sa serverom.` }
          }));

          if (!res.ok && !json.error) {
            return {
              data: null,
              error: { message: `HTTP ${res.status}: ${res.statusText || 'Neuspešan zahtev'}` }
            };
          }

          return {
            data: json.data ?? null,
            error: json.error ?? null
          };
        } catch (err: any) {
          return {
            data: null,
            error: { message: err?.message || 'Greška pri povezivanju sa serverom.' }
          };
        }
      })();
    }
    return this.executionPromise;
  }

  then<TResult1 = { data: any; error: any }, TResult2 = never>(
    onfulfilled?: ((value: { data: any; error: any }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  catch<TResult = never>(
    onrejected?: ((reason: any) => TResult | PromiseLike<TResult>) | null
  ): Promise<{ data: any; error: any } | TResult> {
    return this.execute().catch(onrejected);
  }
}

export const supabase = {
  from(table: string) {
    return new ProxyQueryBuilder(table);
  }
};

export function getClientConfig() {
  return {
    url: DEFAULT_SUPABASE_URL,
    keyMode: 'server_proxy' as const
  };
}
