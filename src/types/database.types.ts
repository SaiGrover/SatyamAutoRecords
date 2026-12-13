/**
 * Database types for the schema in supabase/migrations.
 *
 * Regenerate after any schema change with:
 *   npx supabase gen types typescript --project-id <project-ref> --schema public > src/types/database.types.ts
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type PaymentMethod = 'cash' | 'upi' | 'bank_transfer' | 'cheque' | 'other';
export type InvoiceStatus = 'paid' | 'partial' | 'unpaid' | 'void';
export type ClientStatus = 'paid' | 'outstanding' | 'overdue';
export type MatchType = 'exact' | 'high' | 'medium' | 'low';

export type Database = {
  public: {
    Tables: {
      businesses: {
        Row: { id: string; owner_id: string; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      clients: {
        Row: {
          id: string;
          business_id: string;
          business_name: string;
          normalized_business_name: string;
          contact_person: string | null;
          phone: string | null;
          alternate_phone: string | null;
          whatsapp_number: string | null;
          gstin: string | null;
          address: string | null;
          city: string | null;
          state: string | null;
          pincode: string | null;
          notes: string | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: {
          business_name?: string;
          contact_person?: string | null;
          phone?: string | null;
          alternate_phone?: string | null;
          whatsapp_number?: string | null;
          gstin?: string | null;
          address?: string | null;
          city?: string | null;
          state?: string | null;
          pincode?: string | null;
          notes?: string | null;
          is_active?: boolean;
        };
        Relationships: [];
      };
      transactions: {
        Row: {
          id: string;
          business_id: string;
          client_id: string;
          invoice_number: string;
          transaction_date: string;
          due_date: string | null;
          description: string | null;
          total_amount: number;
          notes: string | null;
          idempotency_key: string;
          created_by: string | null;
          voided_at: string | null;
          void_reason: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      transaction_items: {
        Row: {
          id: string;
          business_id: string;
          transaction_id: string;
          position: number;
          item_description: string;
          quantity: number;
          unit_price: number;
          line_total: number;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      payments: {
        Row: {
          id: string;
          business_id: string;
          client_id: string;
          payment_date: string;
          amount: number;
          payment_method: PaymentMethod;
          reference_number: string | null;
          notes: string | null;
          idempotency_key: string;
          created_by: string | null;
          voided_at: string | null;
          void_reason: string | null;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      payment_allocations: {
        Row: {
          id: string;
          business_id: string;
          payment_id: string;
          transaction_id: string | null;
          opening_balance_id: string | null;
          allocated_amount: number;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      opening_balances: {
        Row: {
          id: string;
          business_id: string;
          client_id: string;
          amount: number;
          effective_date: string;
          notes: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      company_settings: {
        Row: {
          id: string;
          business_id: string;
          company_name: string;
          logo_url: string | null;
          address: string | null;
          state_name: string | null;
          state_code: string | null;
          phone: string | null;
          email: string | null;
          gstin: string | null;
          website: string | null;
          letterhead_header: string | null;
          footer_text: string | null;
          authorized_signatory: string | null;
          invoice_prefix: string;
          default_payment_method: PaymentMethod;
          updated_at: string;
        };
        Insert: never;
        Update: {
          company_name?: string;
          logo_url?: string | null;
          address?: string | null;
          state_name?: string | null;
          state_code?: string | null;
          phone?: string | null;
          email?: string | null;
          gstin?: string | null;
          website?: string | null;
          letterhead_header?: string | null;
          footer_text?: string | null;
          authorized_signatory?: string | null;
          invoice_prefix?: string;
          default_payment_method?: PaymentMethod;
        };
        Relationships: [];
      };
      audit_logs: {
        Row: {
          id: string;
          business_id: string;
          user_id: string | null;
          entity_type: string;
          entity_id: string;
          action: string;
          previous_data: Json | null;
          new_data: Json | null;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: {
      transaction_balances: {
        Row: {
          id: string;
          business_id: string;
          client_id: string;
          client_name: string;
          invoice_number: string;
          transaction_date: string;
          due_date: string | null;
          description: string | null;
          notes: string | null;
          total_amount: number;
          paid_amount: number;
          balance: number;
          status: InvoiceStatus;
          is_overdue: boolean;
          days_overdue: number;
          voided_at: string | null;
          void_reason: string | null;
          created_at: string;
          updated_at: string;
        };
        Relationships: [];
      };
      opening_balance_balances: {
        Row: {
          id: string;
          business_id: string;
          client_id: string;
          amount: number;
          effective_date: string;
          notes: string | null;
          created_at: string;
          paid_amount: number;
          balance: number;
        };
        Relationships: [];
      };
      client_balances: {
        Row: {
          id: string;
          business_id: string;
          business_name: string;
          normalized_business_name: string;
          contact_person: string | null;
          phone: string | null;
          whatsapp_number: string | null;
          city: string | null;
          is_active: boolean;
          created_at: string;
          opening_balance: number;
          total_orders: number;
          total_purchases: number;
          total_paid: number;
          outstanding: number;
          overdue_amount: number;
          last_transaction_date: string | null;
          last_payment_date: string | null;
          oldest_pending_date: string | null;
          oldest_overdue_due_date: string | null;
          days_overdue: number;
          last_activity_date: string | null;
          status: ClientStatus;
        };
        Relationships: [];
      };
      payment_details: {
        Row: {
          id: string;
          business_id: string;
          client_id: string;
          client_name: string;
          payment_date: string;
          amount: number;
          payment_method: PaymentMethod;
          reference_number: string | null;
          notes: string | null;
          voided_at: string | null;
          void_reason: string | null;
          created_at: string;
          allocation_count: number;
          allocated_to: string | null;
        };
        Relationships: [];
      };
      payment_allocation_details: {
        Row: {
          id: string;
          business_id: string;
          payment_id: string;
          transaction_id: string | null;
          opening_balance_id: string | null;
          allocated_amount: number;
          client_id: string;
          payment_date: string;
          payment_method: PaymentMethod;
          reference_number: string | null;
          payment_amount: number;
          payment_voided_at: string | null;
          invoice_number: string | null;
          transaction_date: string | null;
          invoice_total: number | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      normalize_business_name: { Args: { p_name: string }; Returns: string };
      search_similar_clients: {
        Args: { p_query: string; p_limit?: number };
        Returns: {
          id: string;
          business_name: string;
          contact_person: string | null;
          phone: string | null;
          city: string | null;
          is_active: boolean;
          outstanding: number;
          last_transaction_date: string | null;
          score: number;
          match_type: MatchType;
        }[];
      };
      create_client: {
        Args: { p_client: Json; p_opening_balance?: number; p_opening_date?: string | null; p_confirm_distinct?: boolean };
        Returns: string;
      };
      set_opening_balance: {
        Args: { p_client_id: string; p_amount: number; p_effective_date?: string | null; p_notes?: string | null };
        Returns: string;
      };
      create_transaction_with_initial_payment: {
        Args: {
          p_client_id: string;
          p_invoice_number: string;
          p_transaction_date: string;
          p_due_date: string | null;
          p_description: string | null;
          p_notes: string | null;
          p_items: Json;
          p_initial_payment: number;
          p_payment_method: string | null;
          p_payment_reference: string | null;
          p_idempotency_key: string;
        };
        Returns: Json;
      };
      allocate_payment_to_invoices: {
        Args: {
          p_client_id: string;
          p_amount: number;
          p_payment_date: string;
          p_payment_method: string;
          p_reference_number: string | null;
          p_notes: string | null;
          p_allocations: Json;
          p_idempotency_key: string;
        };
        Returns: Json;
      };
      record_payment: {
        Args: {
          p_transaction_id: string;
          p_amount: number;
          p_payment_date: string;
          p_payment_method: string;
          p_reference_number: string | null;
          p_notes: string | null;
          p_idempotency_key: string;
        };
        Returns: Json;
      };
      void_payment: { Args: { p_payment_id: string; p_reason: string }; Returns: undefined };
      void_transaction: { Args: { p_transaction_id: string; p_reason: string }; Returns: undefined };
      update_transaction_details: {
        Args: { p_transaction_id: string; p_due_date: string | null; p_description: string | null; p_notes: string | null };
        Returns: undefined;
      };
      get_client_financial_summary: { Args: { p_client_id: string }; Returns: Json };
      get_outstanding_report: {
        Args: { p_only_overdue?: boolean };
        Returns: {
          client_id: string;
          client_name: string;
          phone: string | null;
          opening_balance: number;
          total_purchases: number;
          total_payments: number;
          outstanding: number;
          overdue_amount: number;
          oldest_pending_invoice: string | null;
          oldest_pending_invoice_date: string | null;
          last_payment_date: string | null;
          days_overdue: number;
        }[];
      };
      suggest_invoice_number: { Args: Record<PropertyKey, never>; Returns: string };
      keep_alive: { Args: Record<PropertyKey, never>; Returns: string };
      find_clients_by_phone: { Args: { p_phone: string }; Returns: string[] };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
