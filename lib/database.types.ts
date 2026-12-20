/**
 * Types for the families schema (supabase/DB_Setup.sql), written by hand in
 * the shape `supabase gen types typescript` produces. Keep them in step with
 * the SQL: __tests__/db/database-types.test.ts checks the table, column and
 * function names against DB_Setup.sql.
 *
 * Amounts are bigint paise in the database. supabase-js returns them as JSON
 * numbers, which are exact up to Number.MAX_SAFE_INTEGER paise (about 90
 * lakh crore rupees).
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type MemberLevel = 'admin' | 'member';
export type MemberStatus = 'placeholder' | 'invited' | 'active' | 'declined' | 'revoked';
export type ValueSource = 'manual' | 'refresh' | 'import' | 'migrated';
export type CategoryKey =
  | 'direct_equity'
  | 'esops'
  | 'equity_pms'
  | 'ulip'
  | 'real_estate'
  | 'real_estate_funds'
  | 'private_equity'
  | 'equity_mutual_funds'
  | 'structured_products_equity'
  | 'us_stocks'
  | 'bank_balance'
  | 'debt_mutual_funds'
  | 'endowment_plans'
  | 'fixed_deposits'
  | 'nps'
  | 'epf'
  | 'ppf'
  | 'structured_products_debt'
  | 'gold_etfs_funds'
  | 'bonds';
export type LoginMode = 'user_types' | 'autofill' | 'auto';

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: '12';
  };
  public: {
    Tables: {
      families: {
        Row: {
          id: string;
          name: string;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          name?: string;
        };
        Relationships: [];
      };
      family_members: {
        Row: {
          id: string;
          family_id: string;
          invited_email: string | null;
          user_id: string | null;
          accepted_user_id: string | null;
          display_name: string;
          level: MemberLevel;
          status: MemberStatus;
          legacy_profile_id: string | null;
          created_at: string;
          updated_at: string;
          deleted_at: string | null;
        };
        Insert: {
          id?: string;
          family_id: string;
          invited_email?: string | null;
          user_id?: string | null;
          display_name: string;
          level?: MemberLevel;
          status?: MemberStatus;
        };
        Update: {
          invited_email?: string | null;
          user_id?: string | null;
          display_name?: string;
          level?: MemberLevel;
          status?: MemberStatus;
          deleted_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'family_members_family_id_fkey';
            columns: ['family_id'];
            isOneToOne: false;
            referencedRelation: 'families';
            referencedColumns: ['id'];
          },
        ];
      };
      category_values: {
        Row: {
          id: string;
          member_id: string;
          value_date: string;
          category: CategoryKey;
          value_paise: number;
          source: ValueSource;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          member_id: string;
          value_date: string;
          category: CategoryKey;
          value_paise: number;
          source: Exclude<ValueSource, 'migrated'>;
        };
        Update: {
          value_paise?: number;
          source?: Exclude<ValueSource, 'migrated'>;
        };
        Relationships: [
          {
            foreignKeyName: 'category_values_member_id_fkey';
            columns: ['member_id'];
            isOneToOne: false;
            referencedRelation: 'family_members';
            referencedColumns: ['id'];
          },
        ];
      };
      holdings: {
        Row: {
          id: string;
          member_id: string;
          provider_login_id: string | null;
          category: CategoryKey;
          kind: string;
          label: string;
          ref: string | null;
          maturity_date: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          member_id: string;
          provider_login_id?: string | null;
          category: CategoryKey;
          kind: string;
          label: string;
          ref?: string | null;
          maturity_date?: string | null;
        };
        Update: {
          provider_login_id?: string | null;
          label?: string;
          ref?: string | null;
          maturity_date?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'holdings_member_id_fkey';
            columns: ['member_id'];
            isOneToOne: false;
            referencedRelation: 'family_members';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'holdings_provider_login_id_fkey';
            columns: ['provider_login_id'];
            isOneToOne: false;
            referencedRelation: 'provider_logins';
            referencedColumns: ['id'];
          },
        ];
      };
      holding_values: {
        Row: {
          id: string;
          holding_id: string;
          member_id: string;
          value_date: string;
          value_paise: number;
          units: number | null;
          price_micros: number | null;
          usd_cents: number | null;
          fx_rate_micros: number | null;
          fx_rate_date: string | null;
          usd_typed_on: string | null;
          source: ValueSource;
          refreshed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          holding_id: string;
          member_id: string;
          value_date: string;
          value_paise: number;
          units?: number | null;
          price_micros?: number | null;
          usd_cents?: number | null;
          fx_rate_micros?: number | null;
          fx_rate_date?: string | null;
          usd_typed_on?: string | null;
          source: Exclude<ValueSource, 'migrated'>;
          refreshed_at?: string | null;
        };
        Update: {
          value_paise?: number;
          units?: number | null;
          price_micros?: number | null;
          usd_cents?: number | null;
          fx_rate_micros?: number | null;
          fx_rate_date?: string | null;
          usd_typed_on?: string | null;
          source?: Exclude<ValueSource, 'migrated'>;
          refreshed_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'holding_values_holding_id_fkey';
            columns: ['holding_id'];
            isOneToOne: false;
            referencedRelation: 'holdings';
            referencedColumns: ['id'];
          },
        ];
      };
      vault_keys: {
        Row: {
          user_id: string;
          kdf: 'pbkdf2-sha256';
          iterations: number;
          salt: string;
          wrapped_dek: string;
          wrap_iv: string;
          created_at: string;
          rotated_at: string | null;
        };
        Insert: {
          user_id?: string;
          kdf?: 'pbkdf2-sha256';
          iterations?: number;
          salt: string;
          wrapped_dek: string;
          wrap_iv: string;
          rotated_at?: string | null;
        };
        Update: {
          iterations?: number;
          salt?: string;
          wrapped_dek?: string;
          wrap_iv?: string;
          rotated_at?: string | null;
        };
        Relationships: [];
      };
      provider_logins: {
        Row: {
          id: string;
          user_id: string;
          member_id: string;
          provider: string;
          label: string;
          login_mode: LoginMode;
          login_mode_cap: LoginMode | null;
          login_cap_reason: 'security_prompt' | null;
          login_cap_set_at: string | null;
          login_cap_blocked_until: string | null;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string;
          member_id: string;
          provider: string;
          label: string;
          login_mode?: LoginMode;
          login_mode_cap?: LoginMode | null;
          login_cap_reason?: 'security_prompt' | null;
          login_cap_set_at?: string | null;
          login_cap_blocked_until?: string | null;
          sort_order?: number;
        };
        Update: {
          label?: string;
          login_mode?: LoginMode;
          login_mode_cap?: LoginMode | null;
          login_cap_reason?: 'security_prompt' | null;
          login_cap_set_at?: string | null;
          login_cap_blocked_until?: string | null;
          sort_order?: number;
        };
        Relationships: [];
      };
      provider_login_secrets: {
        Row: {
          id: string;
          user_id: string;
          login_id: string;
          field: string;
          ct: string;
          iv: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string;
          login_id: string;
          field: string;
          ct: string;
          iv: string;
        };
        Update: {
          ct?: string;
          iv?: string;
        };
        Relationships: [];
      };
      refresh_runs: {
        Row: {
          id: string;
          user_id: string;
          record_date: string;
          mode: 'full' | 'retry_failed';
          parent_run_id: string | null;
          device: string;
          status: 'running' | 'done' | 'partial' | 'cancelled';
          started_at: string;
          finished_at: string | null;
        };
        Insert: {
          id?: string;
          user_id?: string;
          record_date: string;
          mode: 'full' | 'retry_failed';
          parent_run_id?: string | null;
          device: string;
          status?: 'running' | 'done' | 'partial' | 'cancelled';
          finished_at?: string | null;
        };
        Update: {
          status?: 'running' | 'done' | 'partial' | 'cancelled';
          finished_at?: string | null;
        };
        Relationships: [];
      };
      refresh_steps: {
        Row: {
          id: string;
          user_id: string;
          run_id: string;
          login_id: string | null;
          holding_id: string | null;
          kind: 'login' | 'read' | 'import';
          status: 'pending' | 'running' | 'needs_user' | 'done' | 'failed' | 'skipped';
          error_code: string | null;
          step_order: number;
          retry_of: string | null;
          started_at: string | null;
          finished_at: string | null;
        };
        Insert: {
          id?: string;
          user_id?: string;
          run_id: string;
          login_id?: string | null;
          holding_id?: string | null;
          kind: 'login' | 'read' | 'import';
          status?: 'pending' | 'running' | 'needs_user' | 'done' | 'failed' | 'skipped';
          error_code?: string | null;
          step_order: number;
          retry_of?: string | null;
          started_at?: string | null;
          finished_at?: string | null;
        };
        Update: {
          status?: 'pending' | 'running' | 'needs_user' | 'done' | 'failed' | 'skipped';
          error_code?: string | null;
          started_at?: string | null;
          finished_at?: string | null;
        };
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      create_family: {
        Args: { p_name: string; p_display_name: string };
        Returns: string;
      };
      claim_placeholder: {
        Args: { p_placeholder: string };
        Returns: string;
      };
      save_category_values: {
        Args: { p_member: string; p_date: string; p_values: Json; p_source?: string };
        Returns: number;
      };
      save_holding_values: {
        Args: { p_member: string; p_date: string; p_values: Json; p_source?: string };
        Returns: number;
      };
      family_daily_totals: {
        Args: { p_family: string; p_members: string[] | null; p_from: string | null; p_to: string | null };
        Returns: { member_id: string; value_date: string; category: CategoryKey; value_paise: number }[];
      };
      is_family_member: { Args: { p_family: string }; Returns: boolean };
      is_family_admin: { Args: { p_family: string }; Returns: boolean };
      is_family_invitee: { Args: { p_family: string }; Returns: boolean };
      is_new_family_creator: { Args: { p_family: string }; Returns: boolean };
      is_own_member: { Args: { p_member: string }; Returns: boolean };
      is_member_visible: { Args: { p_member: string }; Returns: boolean };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};

export type Tables<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T]['Row'];
