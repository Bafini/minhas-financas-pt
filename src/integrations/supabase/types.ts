export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.4"
  }
  public: {
    Tables: {
      audit_logs: {
        Row: {
          action: string
          created_at: string | null
          entity_id: string | null
          entity_type: string
          id: string
          new_data: Json | null
          old_data: Json | null
          source: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string | null
          entity_id?: string | null
          entity_type: string
          id?: string
          new_data?: Json | null
          old_data?: Json | null
          source?: string | null
          user_id: string
        }
        Update: {
          action?: string
          created_at?: string | null
          entity_id?: string | null
          entity_type?: string
          id?: string
          new_data?: Json | null
          old_data?: Json | null
          source?: string | null
          user_id?: string
        }
        Relationships: []
      }
      backup_history: {
        Row: {
          completed_at: string | null
          created_at: string
          encrypted: boolean | null
          file_size_bytes: number | null
          fingerprint: string | null
          format_version: string
          id: string
          kind: string
          purpose: string
          status: string
          transaction_count: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          encrypted?: boolean | null
          file_size_bytes?: number | null
          fingerprint?: string | null
          format_version: string
          id?: string
          kind: string
          purpose?: string
          status?: string
          transaction_count?: number
          user_id: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          encrypted?: boolean | null
          file_size_bytes?: number | null
          fingerprint?: string | null
          format_version?: string
          id?: string
          kind?: string
          purpose?: string
          status?: string
          transaction_count?: number
          user_id?: string
        }
        Relationships: []
      }
      bank_update_dates: {
        Row: {
          bank_source: string
          id: string
          last_date: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          bank_source: string
          id?: string
          last_date: string
          updated_at?: string
          user_id: string
        }
        Update: {
          bank_source?: string
          id?: string
          last_date?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      budgets: {
        Row: {
          amount: number
          category_id: string | null
          created_at: string | null
          id: string
          month: number
          subcategory_id: string | null
          updated_at: string | null
          user_id: string
          year: number
        }
        ComputedFields: never
        Insert: {
          amount: number
          category_id?: string | null
          created_at?: string | null
          id?: string
          month: number
          subcategory_id?: string | null
          updated_at?: string | null
          user_id: string
          year: number
        }
        Update: {
          amount?: number
          category_id?: string | null
          created_at?: string | null
          id?: string
          month?: number
          subcategory_id?: string | null
          updated_at?: string | null
          user_id?: string
          year?: number
        }
        Relationships: [
          {
            foreignKeyName: "budgets_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "budgets_subcategory_id_fkey"
            columns: ["subcategory_id"]
            isOneToOne: false
            referencedRelation: "subcategories"
            referencedColumns: ["id"]
          },
        ]
      }
      card_expense_subcategories: {
        Row: {
          card_id: string
          created_at: string | null
          id: string
          subcategory_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          card_id: string
          created_at?: string | null
          id?: string
          subcategory_id: string
          user_id: string
        }
        Update: {
          card_id?: string
          created_at?: string | null
          id?: string
          subcategory_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_expense_subcategories_card_id_fkey"
            columns: ["card_id"]
            isOneToOne: false
            referencedRelation: "fuel_cards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "card_expense_subcategories_subcategory_id_fkey"
            columns: ["subcategory_id"]
            isOneToOne: false
            referencedRelation: "subcategories"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          created_at: string | null
          group_type: Database["public"]["Enums"]["macro_group"]
          id: string
          is_active: boolean | null
          name: string
          sort_order: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          group_type: Database["public"]["Enums"]["macro_group"]
          id?: string
          is_active?: boolean | null
          name: string
          sort_order?: number | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          group_type?: Database["public"]["Enums"]["macro_group"]
          id?: string
          is_active?: boolean | null
          name?: string
          sort_order?: number | null
          user_id?: string
        }
        Relationships: []
      }
      event_labels: {
        Row: {
          color: string | null
          created_at: string | null
          description: string | null
          id: string
          is_active: boolean
          name: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          color?: string | null
          created_at?: string | null
          description?: string | null
          id?: string
          is_active?: boolean
          name: string
          user_id: string
        }
        Update: {
          color?: string | null
          created_at?: string | null
          description?: string | null
          id?: string
          is_active?: boolean
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      fuel_cards: {
        Row: {
          card_name: string
          card_type: string
          created_at: string | null
          effective_from: string
          effective_to: string | null
          id: string
          income_subcategory_id: string | null
          is_active: boolean
          limit_type: string
          monthly_limit: number
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          card_name: string
          card_type?: string
          created_at?: string | null
          effective_from?: string
          effective_to?: string | null
          id?: string
          income_subcategory_id?: string | null
          is_active?: boolean
          limit_type?: string
          monthly_limit: number
          updated_at?: string | null
          user_id: string
        }
        Update: {
          card_name?: string
          card_type?: string
          created_at?: string | null
          effective_from?: string
          effective_to?: string | null
          id?: string
          income_subcategory_id?: string | null
          is_active?: boolean
          limit_type?: string
          monthly_limit?: number
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "fuel_cards_income_subcategory_id_fkey"
            columns: ["income_subcategory_id"]
            isOneToOne: false
            referencedRelation: "subcategories"
            referencedColumns: ["id"]
          },
        ]
      }
      import_rows: {
        Row: {
          created_at: string | null
          error_message: string | null
          id: string
          import_id: string
          is_duplicate: boolean | null
          raw_data: NonNullable<Json>
          row_number: number
          status: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          error_message?: string | null
          id?: string
          import_id: string
          is_duplicate?: boolean | null
          raw_data: NonNullable<Json>
          row_number: number
          status?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          error_message?: string | null
          id?: string
          import_id?: string
          is_duplicate?: boolean | null
          raw_data?: NonNullable<Json>
          row_number?: number
          status?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "import_rows_import_id_fkey"
            columns: ["import_id"]
            isOneToOne: false
            referencedRelation: "imports"
            referencedColumns: ["id"]
          },
        ]
      }
      import_rules: {
        Row: {
          account_ref: string | null
          auto_learned: boolean
          bank_source: string
          category_id: string | null
          conditions: Json | null
          created_at: string
          hit_count: number
          id: string
          is_active: boolean
          last_used_at: string | null
          macro_group: Database["public"]["Enums"]["macro_group"] | null
          match_field: string
          match_pattern: string
          name: string | null
          priority: number
          recurring_rule_id: string | null
          rule_type: string
          subcategory_id: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          account_ref?: string | null
          auto_learned?: boolean
          bank_source?: string
          category_id?: string | null
          conditions?: Json | null
          created_at?: string
          hit_count?: number
          id?: string
          is_active?: boolean
          last_used_at?: string | null
          macro_group?: Database["public"]["Enums"]["macro_group"] | null
          match_field?: string
          match_pattern: string
          name?: string | null
          priority?: number
          recurring_rule_id?: string | null
          rule_type?: string
          subcategory_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          account_ref?: string | null
          auto_learned?: boolean
          bank_source?: string
          category_id?: string | null
          conditions?: Json | null
          created_at?: string
          hit_count?: number
          id?: string
          is_active?: boolean
          last_used_at?: string | null
          macro_group?: Database["public"]["Enums"]["macro_group"] | null
          match_field?: string
          match_pattern?: string
          name?: string | null
          priority?: number
          recurring_rule_id?: string | null
          rule_type?: string
          subcategory_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      imports: {
        Row: {
          bank_source: string | null
          created_at: string | null
          duplicate_rows: number | null
          error_rows: number | null
          filename: string
          id: string
          imported_rows: number | null
          status: string | null
          total_rows: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          bank_source?: string | null
          created_at?: string | null
          duplicate_rows?: number | null
          error_rows?: number | null
          filename: string
          id?: string
          imported_rows?: number | null
          status?: string | null
          total_rows?: number | null
          user_id: string
        }
        Update: {
          bank_source?: string | null
          created_at?: string | null
          duplicate_rows?: number | null
          error_rows?: number | null
          filename?: string
          id?: string
          imported_rows?: number | null
          status?: string | null
          total_rows?: number | null
          user_id?: string
        }
        Relationships: []
      }
      partnerships: {
        Row: {
          created_at: string | null
          id: string
          permission_level: string
          requester_id: string
          status: string
          target_email: string
          target_id: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          permission_level?: string
          requester_id: string
          status?: string
          target_email: string
          target_id?: string | null
          updated_at?: string | null
        }
        Update: {
          created_at?: string | null
          id?: string
          permission_level?: string
          requester_id?: string
          status?: string
          target_email?: string
          target_id?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_url: string | null
          categorization_engine: string
          created_at: string | null
          currency: string | null
          date_format: string
          display_name: string | null
          id: string
          locale: string | null
          movements_updated_until: string | null
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          categorization_engine?: string
          created_at?: string | null
          currency?: string | null
          date_format?: string
          display_name?: string | null
          id?: string
          locale?: string | null
          movements_updated_until?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          avatar_url?: string | null
          categorization_engine?: string
          created_at?: string | null
          currency?: string | null
          date_format?: string
          display_name?: string | null
          id?: string
          locale?: string | null
          movements_updated_until?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      recurring_rules: {
        Row: {
          amount: number
          category_id: string | null
          created_at: string | null
          day_of_period: number | null
          end_date: string | null
          frequency: Database["public"]["Enums"]["frequency_type"]
          id: string
          is_active: boolean | null
          macro_group: Database["public"]["Enums"]["macro_group"]
          name: string
          notes: string | null
          start_date: string
          subcategory_id: string | null
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          category_id?: string | null
          created_at?: string | null
          day_of_period?: number | null
          end_date?: string | null
          frequency: Database["public"]["Enums"]["frequency_type"]
          id?: string
          is_active?: boolean | null
          macro_group: Database["public"]["Enums"]["macro_group"]
          name: string
          notes?: string | null
          start_date: string
          subcategory_id?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          amount?: number
          category_id?: string | null
          created_at?: string | null
          day_of_period?: number | null
          end_date?: string | null
          frequency?: Database["public"]["Enums"]["frequency_type"]
          id?: string
          is_active?: boolean | null
          macro_group?: Database["public"]["Enums"]["macro_group"]
          name?: string
          notes?: string | null
          start_date?: string
          subcategory_id?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "recurring_rules_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recurring_rules_subcategory_id_fkey"
            columns: ["subcategory_id"]
            isOneToOne: false
            referencedRelation: "subcategories"
            referencedColumns: ["id"]
          },
        ]
      }
      saved_filters: {
        Row: {
          created_at: string | null
          filter_config: NonNullable<Json>
          id: string
          name: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          filter_config: NonNullable<Json>
          id?: string
          name: string
          user_id: string
        }
        Update: {
          created_at?: string | null
          filter_config?: NonNullable<Json>
          id?: string
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      subcategories: {
        Row: {
          category_id: string
          created_at: string | null
          id: string
          is_active: boolean | null
          name: string
          sort_order: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          category_id: string
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          sort_order?: number | null
          user_id: string
        }
        Update: {
          category_id?: string
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          sort_order?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subcategories_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      telegram_bot_state: {
        Row: {
          id: number
          update_offset: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          id: number
          update_offset?: number
          updated_at?: string
        }
        Update: {
          id?: number
          update_offset?: number
          updated_at?: string
        }
        Relationships: []
      }
      telegram_user_links: {
        Row: {
          active_card_id: string | null
          chat_id: number | null
          created_at: string | null
          id: string
          link_code: string | null
          link_code_expires: string | null
          mode: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active_card_id?: string | null
          chat_id?: number | null
          created_at?: string | null
          id?: string
          link_code?: string | null
          link_code_expires?: string | null
          mode?: string | null
          user_id: string
        }
        Update: {
          active_card_id?: string | null
          chat_id?: number | null
          created_at?: string | null
          id?: string
          link_code?: string | null
          link_code_expires?: string | null
          mode?: string | null
          user_id?: string
        }
        Relationships: []
      }
      transactions: {
        Row: {
          account_ref: string | null
          amount: number
          auto_generated: boolean | null
          bank_source: string | null
          booking_date: string | null
          categorization_method: string | null
          categorized_at: string | null
          categorized_by_rule_id: string | null
          category_id: string | null
          counterparty: string | null
          created_at: string | null
          currency: string | null
          date: string
          direction: string | null
          event_label: string | null
          exclude_from_kpis: boolean | null
          external_ref: string | null
          fuel_card_id: string | null
          id: string
          import_id: string | null
          ingestion_source: string | null
          is_duplicate: boolean | null
          is_extraordinary: boolean | null
          is_recurring: boolean | null
          linked_transaction_id: string | null
          macro_group: Database["public"]["Enums"]["macro_group"]
          normalized_description: string | null
          notes: string | null
          original_description: string | null
          recurring_rule_id: string | null
          subcategory_id: string | null
          transaction_type: string | null
          updated_at: string | null
          user_id: string
          value_date: string | null
        }
        ComputedFields: never
        Insert: {
          account_ref?: string | null
          amount: number
          auto_generated?: boolean | null
          bank_source?: string | null
          booking_date?: string | null
          categorization_method?: string | null
          categorized_at?: string | null
          categorized_by_rule_id?: string | null
          category_id?: string | null
          counterparty?: string | null
          created_at?: string | null
          currency?: string | null
          date: string
          direction?: string | null
          event_label?: string | null
          exclude_from_kpis?: boolean | null
          external_ref?: string | null
          fuel_card_id?: string | null
          id?: string
          import_id?: string | null
          ingestion_source?: string | null
          is_duplicate?: boolean | null
          is_extraordinary?: boolean | null
          is_recurring?: boolean | null
          linked_transaction_id?: string | null
          macro_group: Database["public"]["Enums"]["macro_group"]
          normalized_description?: string | null
          notes?: string | null
          original_description?: string | null
          recurring_rule_id?: string | null
          subcategory_id?: string | null
          transaction_type?: string | null
          updated_at?: string | null
          user_id: string
          value_date?: string | null
        }
        Update: {
          account_ref?: string | null
          amount?: number
          auto_generated?: boolean | null
          bank_source?: string | null
          booking_date?: string | null
          categorization_method?: string | null
          categorized_at?: string | null
          categorized_by_rule_id?: string | null
          category_id?: string | null
          counterparty?: string | null
          created_at?: string | null
          currency?: string | null
          date?: string
          direction?: string | null
          event_label?: string | null
          exclude_from_kpis?: boolean | null
          external_ref?: string | null
          fuel_card_id?: string | null
          id?: string
          import_id?: string | null
          ingestion_source?: string | null
          is_duplicate?: boolean | null
          is_extraordinary?: boolean | null
          is_recurring?: boolean | null
          linked_transaction_id?: string | null
          macro_group?: Database["public"]["Enums"]["macro_group"]
          normalized_description?: string | null
          notes?: string | null
          original_description?: string | null
          recurring_rule_id?: string | null
          subcategory_id?: string | null
          transaction_type?: string | null
          updated_at?: string | null
          user_id?: string
          value_date?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "transactions_categorized_by_rule_id_fkey"
            columns: ["categorized_by_rule_id"]
            isOneToOne: false
            referencedRelation: "import_rules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_fuel_card_id_fkey"
            columns: ["fuel_card_id"]
            isOneToOne: false
            referencedRelation: "fuel_cards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_import_id_fkey"
            columns: ["import_id"]
            isOneToOne: false
            referencedRelation: "imports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_linked_transaction_id_fkey"
            columns: ["linked_transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_recurring_rule_id_fkey"
            columns: ["recurring_rule_id"]
            isOneToOne: false
            referencedRelation: "recurring_rules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_subcategory_id_fkey"
            columns: ["subcategory_id"]
            isOneToOne: false
            referencedRelation: "subcategories"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      ensure_default_categories: { Args: Record<PropertyKey, never>; Returns: undefined }
      backup_account_state: { Args: Record<PropertyKey, never>; Returns: Json }
      backup_export_begin: {
        Args: { p_format_version: string; p_kind: string; p_purpose: string }
        Returns: Json
      }
      backup_export_finish: {
        Args: {
          p_client_fingerprint: string
          p_encrypted: boolean
          p_file_size: number
          p_history: string
          p_ok: boolean
        }
        Returns: Json
      }
      backup_export_page: {
        Args: { p_after?: string; p_entity: string; p_limit?: number }
        Returns: Json
      }
      backup_restore_begin: {
        Args: { p_kind: string; p_mode: string; p_safety_backup?: string }
        Returns: Json
      }
      backup_restore_cancel: { Args: { p_operation: string }; Returns: boolean }
      backup_restore_commit: {
        Args: { p_operation: string; p_payload_hash: string }
        Returns: Json
      }
      backup_restore_seal: { Args: { p_operation: string }; Returns: Json }
      backup_restore_stage: {
        Args: {
          p_chunk: number
          p_entity: string
          p_operation: string
          p_rows: Json
        }
        Returns: number
      }
      backup_restore_status: { Args: { p_operation: string }; Returns: Json }
      find_user_id_by_email: { Args: { _email: string }; Returns: string }
      get_partner_id: { Args: { _user_id: string }; Returns: string }
      get_partner_permission: { Args: { _user_id: string }; Returns: string }
      is_partnership_member: {
        Args: { _profile_user_id: string; _viewer_id: string }
        Returns: boolean
      }
    }
    Enums: {
      frequency_type: "daily" | "weekly" | "monthly" | "quarterly" | "yearly"
      macro_group: "Rendimentos" | "Investimentos" | "Despesas"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      frequency_type: ["daily", "weekly", "monthly", "quarterly", "yearly"],
      macro_group: ["Rendimentos", "Investimentos", "Despesas"],
    },
  },
} as const
