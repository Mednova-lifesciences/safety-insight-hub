export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.15";
  };
  public: {
    Tables: {
      // Tables from 20261215090000_global_safety_monitoring.sql.
      pv_external_evidence: {
        Row: {
          id: string; organization_id: string; product_id: string | null; source_id: string | null;
          source_name: string; source_type: string; evidence_class: string; evidence_category: string;
          source_record_id: string | null; original_url: string | null; canonical_url: string | null;
          title: string; authors: Json; publisher: string | null; abstract: string | null; content: string | null;
          doi: string | null; pmid: string | null; pmcid: string | null; jurisdiction: string;
          publication_date: string | null; regulatory_issue_date: string | null; reported_event_date: string | null;
          last_source_update: string | null; retrieved_at: string; search_query: string | null; retrieval_method: string | null;
          full_text_available: boolean; extraction_status: string; duplicate_fingerprint: string;
          product_match_evidence: Json; ai_relevance: string | null; ai_rationale: string | null;
          ai_extraction: Json | null; supporting_excerpts: Json; screening_status: string;
          psur_inclusion_status: string; signal_status: string; reviewer: string | null; reviewed_at: string | null;
          exclusion_reason: string | null; is_demo: boolean; data: Json; created_at: string; updated_at: string;
        };
        Insert: never; Update: never; Relationships: [];
      };
      pv_psur_evidence_snapshots: {
        Row: {
          id: string; organization_id: string; psur_draft_id: string; product_id: string | null;
          report_type: string; reporting_period: Json; data_lock_point: string | null; jurisdiction: string | null;
          template_version: string; evidence_selection: Json; search_runs: Json; exclusions: Json; approvals: Json;
          generated_by: string | null; generated_at: string; document_version: string; immutable_hash: string;
          data: Json; created_at: string;
        };
        Insert: {
          id: string; organization_id: string; psur_draft_id: string; product_id?: string | null;
          report_type: string; reporting_period?: Json; data_lock_point?: string | null; jurisdiction?: string | null;
          template_version: string; evidence_selection?: Json; search_runs?: Json; exclusions?: Json; approvals?: Json;
          generated_by?: string | null; generated_at?: string; document_version: string; immutable_hash: string;
          data?: Json; created_at?: string;
        };
        Update: never; Relationships: [];
      };
      pv_product_document_field_proposals: {
        Row: {
          id: string
          organization_id: string
          product_id: string
          extraction_id: string
          document_id: string
          document_version_id: string
          target_key: string
          source_field: string
          proposed_value: Json
          source_quote: string | null
          source_reference: string | null
          page_number: number | null
          period_start: string | null
          period_end: string | null
          review_status: string
          applied_value: Json | null
          reviewer_id: string | null
          reviewed_at: string | null
          reason: string | null
          created_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }

      pv_audit_events: {
        Row: {
          data: Json;
          id: string;
          occurred_at: string;
          organization_id: string;
        };
        Insert: {
          data: Json;
          id: string;
          occurred_at?: string;
          organization_id?: string;
        };
        Update: {
          data?: Json;
          id?: string;
          occurred_at?: string;
          organization_id?: string;
        };
        Relationships: [];
      };
      pv_cases: {
        Row: {
          created_at: string;
          data: Json;
          id: string;
          organization_id: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          data: Json;
          id: string;
          organization_id?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          data?: Json;
          id?: string;
          organization_id?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      pv_literature_runs: {
        Row: {
          created_at: string;
          data: Json;
          id: string;
          organization_id: string;
          product_id: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          data: Json;
          id: string;
          organization_id?: string;
          product_id: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          data?: Json;
          id?: string;
          organization_id?: string;
          product_id?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      pv_products: {
        Row: {
          created_at: string;
          data: Json;
          id: string;
          organization_id: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          data: Json;
          id: string;
          organization_id?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          data?: Json;
          id?: string;
          organization_id?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      pv_product_search_profiles: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          missing_required_information: string[];
          organization_id: string;
          product_id: string;
          product_type: string;
          profile: Json;
          status: string;
          updated_at: string;
          version: number;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id: string;
          missing_required_information?: string[];
          organization_id: string;
          product_id: string;
          product_type?: string;
          profile?: Json;
          status?: string;
          updated_at?: string;
          version?: number;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          missing_required_information?: string[];
          organization_id?: string;
          product_id?: string;
          product_type?: string;
          profile?: Json;
          status?: string;
          updated_at?: string;
          version?: number;
        };
        Relationships: [];
      };
      pv_product_identifiers: {
        Row: {
          active: boolean;
          added_by: string | null;
          created_at: string;
          id: string;
          identifier_type: string;
          jurisdiction: string | null;
          organization_id: string;
          product_id: string;
          source: string | null;
          updated_at: string;
          value: string;
          verification_status: string;
          verified_at: string | null;
          verified_by: string | null;
        };
        Insert: {
          active?: boolean;
          added_by?: string | null;
          created_at?: string;
          id: string;
          identifier_type: string;
          jurisdiction?: string | null;
          organization_id: string;
          product_id: string;
          source?: string | null;
          updated_at?: string;
          value: string;
          verification_status?: string;
          verified_at?: string | null;
          verified_by?: string | null;
        };
        Update: {
          active?: boolean;
          added_by?: string | null;
          created_at?: string;
          id?: string;
          identifier_type?: string;
          jurisdiction?: string | null;
          organization_id?: string;
          product_id?: string;
          source?: string | null;
          updated_at?: string;
          value?: string;
          verification_status?: string;
          verified_at?: string | null;
          verified_by?: string | null;
        };
        Relationships: [];
      };
      pv_product_profile_versions: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          organization_id: string;
          product_id: string;
          profile_version: number;
          reason: string | null;
          snapshot: Json;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id: string;
          organization_id: string;
          product_id: string;
          profile_version: number;
          reason?: string | null;
          snapshot: Json;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          organization_id?: string;
          product_id?: string;
          profile_version?: number;
          reason?: string | null;
          snapshot?: Json;
        };
        Relationships: [];
      };
      pv_product_profile_field_audit: {
        Row: {
          action: string;
          actor: string | null;
          created_at: string;
          field_name: string;
          id: string;
          identifier_id: string | null;
          new_value: Json | null;
          organization_id: string;
          previous_value: Json | null;
          product_id: string;
          profile_version: number | null;
        };
        Insert: {
          action: string;
          actor?: string | null;
          created_at?: string;
          field_name: string;
          id: string;
          identifier_id?: string | null;
          new_value?: Json | null;
          organization_id: string;
          previous_value?: Json | null;
          product_id: string;
          profile_version?: number | null;
        };
        Update: {
          action?: string;
          actor?: string | null;
          created_at?: string;
          field_name?: string;
          id?: string;
          identifier_id?: string | null;
          new_value?: Json | null;
          organization_id?: string;
          previous_value?: Json | null;
          product_id?: string;
          profile_version?: number | null;
        };
        Relationships: [];
      };
      pv_coding_history: {
        Row: {
          case_id: string;
          created_at: string;
          data: Json;
          id: string;
        };
        Insert: {
          case_id: string;
          created_at?: string;
          data: Json;
          id: string;
        };
        Update: {
          case_id?: string;
          created_at?: string;
          data?: Json;
          id?: string;
        };
        Relationships: [];
      };
      pv_coding_suggestions: {
        Row: {
          case_id: string;
          data: Json;
          id: string;
        };
        Insert: {
          case_id: string;
          data: Json;
          id: string;
        };
        Update: {
          case_id?: string;
          data?: Json;
          id?: string;
        };
        Relationships: [];
      };
      pv_dictionary_terms: {
        Row: {
          code: string;
          created_at: string;
          dictionary: string;
          dictionary_version: string;
          id: string;
          kind: string;
          synonyms: string[];
          term: string;
        };
        Insert: {
          code: string;
          created_at?: string;
          dictionary: string;
          dictionary_version: string;
          id: string;
          kind: string;
          synonyms?: string[];
          term: string;
        };
        Update: {
          code?: string;
          created_at?: string;
          dictionary?: string;
          dictionary_version?: string;
          id?: string;
          kind?: string;
          synonyms?: string[];
          term?: string;
        };
        Relationships: [];
      };
      pv_intake_conversations: {
        Row: {
          created_at: string;
          data: Json;
          id: string;
          organization_id: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          data: Json;
          id: string;
          organization_id?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          data?: Json;
          id?: string;
          organization_id?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      pv_intake_messages: {
        Row: {
          body: string;
          conversation_id: string;
          created_at: string;
          direction: string;
          id: string;
          organization_id: string;
          sender: string;
          staff_user_id: string | null;
          termii_message_id: string | null;
        };
        Insert: {
          body: string;
          conversation_id: string;
          created_at?: string;
          direction: string;
          id: string;
          organization_id?: string;
          sender: string;
          staff_user_id?: string | null;
          termii_message_id?: string | null;
        };
        Update: {
          body?: string;
          conversation_id?: string;
          created_at?: string;
          direction?: string;
          id?: string;
          organization_id?: string;
          sender?: string;
          staff_user_id?: string | null;
          termii_message_id?: string | null;
        };
        Relationships: [];
      };
      pv_intake_settings: {
        Row: {
          auto_respond_default: boolean;
          organization_id: string;
          required_questions: Json;
          updated_at: string;
          whatsapp_number: string | null;
        };
        Insert: {
          auto_respond_default?: boolean;
          organization_id?: string;
          required_questions?: Json;
          updated_at?: string;
          whatsapp_number?: string | null;
        };
        Update: {
          auto_respond_default?: boolean;
          organization_id?: string;
          required_questions?: Json;
          updated_at?: string;
          whatsapp_number?: string | null;
        };
        Relationships: [];
      };
      pv_regulatory_config: {
        Row: {
          case_id_prefix: string | null;
          environment: string;
          organization_id: string;
          outcome_codes: Json;
          receiver_identifier: string | null;
          receiver_organization: string | null;
          report_type: string | null;
          report_type_confirmed: boolean;
          sender_identifier: string | null;
          sender_organization: string | null;
          sender_person_responsible: string | null;
          sender_type: string | null;
          updated_at: string;
        };
        Insert: {
          case_id_prefix?: string | null;
          environment?: string;
          organization_id?: string;
          outcome_codes?: Json;
          receiver_identifier?: string | null;
          receiver_organization?: string | null;
          report_type?: string | null;
          report_type_confirmed?: boolean;
          sender_identifier?: string | null;
          sender_organization?: string | null;
          sender_person_responsible?: string | null;
          sender_type?: string | null;
          updated_at?: string;
        };
        Update: {
          case_id_prefix?: string | null;
          environment?: string;
          organization_id?: string;
          outcome_codes?: Json;
          receiver_identifier?: string | null;
          receiver_organization?: string | null;
          report_type?: string | null;
          report_type_confirmed?: boolean;
          sender_identifier?: string | null;
          sender_organization?: string | null;
          sender_person_responsible?: string | null;
          sender_type?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      pv_e2b_regulatory_assessments: {
        Row: {
          assessment_type: string;
          case_id: string;
          created_at: string;
          data: Json;
          id: string;
          job_id: string;
          organization_id: string;
          assessment_version: number;
          supersedes_id: string | null;
          updated_at: string;
        };
        Insert: {
          assessment_type: string;
          case_id: string;
          created_at?: string;
          data?: Json;
          id: string;
          job_id: string;
          organization_id?: string;
          assessment_version?: number;
          supersedes_id?: string | null;
          updated_at?: string;
        };
        Update: {
          assessment_type?: string;
          case_id?: string;
          created_at?: string;
          data?: Json;
          id?: string;
          job_id?: string;
          organization_id?: string;
          assessment_version?: number;
          supersedes_id?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      pv_e2b_c17_rules: {
        Row: {
          changed_by: string;
          changed_by_role: string;
          created_at: string;
          id: string;
          jurisdiction: string;
          name: string;
          note: string | null;
          organization_id: string;
          rule: Json;
          status: string;
          supersedes_id: string | null;
          version: string;
        };
        Insert: {
          changed_by: string;
          changed_by_role: string;
          created_at?: string;
          id: string;
          jurisdiction: string;
          name: string;
          note?: string | null;
          organization_id?: string;
          rule: Json;
          status: string;
          supersedes_id?: string | null;
          version: string;
        };
        Update: {
          changed_by?: string;
          changed_by_role?: string;
          created_at?: string;
          id?: string;
          jurisdiction?: string;
          name?: string;
          note?: string | null;
          organization_id?: string;
          rule?: Json;
          status?: string;
          supersedes_id?: string | null;
          version?: string;
        };
        Relationships: [];
      };
      pv_e2b_c17_ai_assessments: {
        Row: {
          assessment_id: string | null;
          case_id: string;
          created_at: string;
          data: Json;
          id: string;
          input_snapshot_hash: string;
          input_version: string;
          model: string | null;
          model_version: string | null;
          organization_id: string;
          prompt_version: string;
          provider: string;
          rule_id: string;
          rule_version: string;
          status: string;
        };
        Insert: {
          assessment_id?: string | null;
          case_id: string;
          created_at?: string;
          data: Json;
          id: string;
          input_snapshot_hash: string;
          input_version: string;
          model?: string | null;
          model_version?: string | null;
          organization_id?: string;
          prompt_version: string;
          provider: string;
          rule_id: string;
          rule_version: string;
          status: string;
        };
        Update: never;
        Relationships: [];
      };
      pv_term_mappings: {
        Row: {
          created_at: string;
          id: string;
          organization_id: string;
          kind: string;
          term: string;
          term_key: string;
          mapped_value: string | null;
          mapped_label: string | null;
          ai_suggestion: string | null;
          ai_suggestion_label: string | null;
          ai_confidence: number | null;
          ai_reason: string | null;
          first_seen_file: string | null;
          decided_by: string | null;
          decided_at: string | null;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          id: string;
          organization_id?: string;
          kind: string;
          term: string;
          term_key: string;
          mapped_value?: string | null;
          mapped_label?: string | null;
          ai_suggestion?: string | null;
          ai_suggestion_label?: string | null;
          ai_confidence?: number | null;
          ai_reason?: string | null;
          first_seen_file?: string | null;
          decided_by?: string | null;
          decided_at?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          organization_id?: string;
          kind?: string;
          term?: string;
          term_key?: string;
          mapped_value?: string | null;
          mapped_label?: string | null;
          ai_suggestion?: string | null;
          ai_suggestion_label?: string | null;
          ai_confidence?: number | null;
          ai_reason?: string | null;
          first_seen_file?: string | null;
          decided_by?: string | null;
          decided_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      pv_reporter_qualification_mappings: {
        Row: {
          created_at: string;
          designation: string;
          designation_key: string;
          id: string;
          organization_id: string;
          qualification_code: string | null;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          designation: string;
          designation_key: string;
          id: string;
          organization_id?: string;
          qualification_code?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          designation?: string;
          designation_key?: string;
          id?: string;
          organization_id?: string;
          qualification_code?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      pv_follow_ups: {
        Row: {
          case_id: string;
          created_at: string;
          data: Json;
          id: string;
        };
        Insert: {
          case_id: string;
          created_at?: string;
          data: Json;
          id: string;
        };
        Update: {
          case_id?: string;
          created_at?: string;
          data?: Json;
          id?: string;
        };
        Relationships: [];
      };
      pv_linelist_issues: {
        Row: {
          data: Json;
          id: string;
          job_id: string;
        };
        Insert: {
          data: Json;
          id: string;
          job_id: string;
        };
        Update: {
          data?: Json;
          id?: string;
          job_id?: string;
        };
        Relationships: [];
      };
      pv_linelist_jobs: {
        Row: {
          created_at: string;
          data: Json;
          id: string;
        };
        Insert: {
          created_at?: string;
          data: Json;
          id: string;
        };
        Update: {
          created_at?: string;
          data?: Json;
          id?: string;
        };
        Relationships: [];
      };
      pv_notifications: {
        Row: {
          created_at: string;
          data: Json;
          id: string;
        };
        Insert: {
          created_at?: string;
          data: Json;
          id: string;
        };
        Update: {
          created_at?: string;
          data?: Json;
          id?: string;
        };
        Relationships: [];
      };
      pv_psur_documents: {
        Row: {
          created_at: string;
          data: Json;
          id: string;
        };
        Insert: {
          created_at?: string;
          data: Json;
          id: string;
        };
        Update: {
          created_at?: string;
          data?: Json;
          id?: string;
        };
        Relationships: [];
      };
      pv_psur_findings: {
        Row: {
          data: Json;
          document_id: string;
          id: string;
        };
        Insert: {
          data: Json;
          document_id: string;
          id: string;
        };
        Update: {
          data?: Json;
          document_id?: string;
          id?: string;
        };
        Relationships: [];
      };
      pv_seriousness: {
        Row: {
          case_id: string;
          data: Json;
          updated_at: string;
        };
        Insert: {
          case_id: string;
          data: Json;
          updated_at?: string;
        };
        Update: {
          case_id?: string;
          data?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      pv_signals: {
        Row: {
          created_at: string;
          data: Json;
          id: string;
        };
        Insert: {
          created_at?: string;
          data: Json;
          id: string;
        };
        Update: {
          created_at?: string;
          data?: Json;
          id?: string;
        };
        Relationships: [];
      };
      pv_cluster_flag_dismissals: {
        Row: {
          created_at: string;
          data: Json;
          id: string;
        };
        Insert: {
          created_at?: string;
          data: Json;
          id: string;
        };
        Update: {
          created_at?: string;
          data?: Json;
          id?: string;
        };
        Relationships: [];
      };
      pv_branches: {
        Row: {
          created_at: string;
          data: Json;
          id: string;
        };
        Insert: {
          created_at?: string;
          data: Json;
          id: string;
        };
        Update: {
          created_at?: string;
          data?: Json;
          id?: string;
        };
        Relationships: [];
      };
      pv_registrations: {
        Row: {
          created_at: string;
          data: Json;
          id: string;
        };
        Insert: {
          created_at?: string;
          data: Json;
          id: string;
        };
        Update: {
          created_at?: string;
          data?: Json;
          id?: string;
        };
        Relationships: [];
      };
      pv_product_documents: {
        Row: {
          id: string;
          organization_id: string;
          product_id: string;
          title: string;
          category: string;
          description: string | null;
          current_version_id: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          organization_id: string;
          product_id: string;
          title: string;
          category: string;
          description?: string | null;
          current_version_id?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          product_id?: string;
          title?: string;
          category?: string;
          description?: string | null;
          current_version_id?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      pv_product_document_versions: {
        Row: {
          id: string;
          organization_id: string;
          document_id: string;
          version_number: number;
          original_filename: string;
          storage_path: string;
          mime_type: string;
          file_extension: string;
          file_size_bytes: number;
          sha256_hash: string | null;
          upload_status: string;
          uploaded_by: string | null;
          created_at: string;
          completed_at: string | null;
        };
        Insert: {
          id: string;
          organization_id: string;
          document_id: string;
          version_number: number;
          original_filename: string;
          storage_path: string;
          mime_type: string;
          file_extension: string;
          file_size_bytes: number;
          sha256_hash?: string | null;
          upload_status?: string;
          uploaded_by?: string | null;
          created_at?: string;
          completed_at?: string | null;
        };
        Update: {
          id?: string;
          organization_id?: string;
          document_id?: string;
          version_number?: number;
          original_filename?: string;
          storage_path?: string;
          mime_type?: string;
          file_extension?: string;
          file_size_bytes?: number;
          sha256_hash?: string | null;
          upload_status?: string;
          uploaded_by?: string | null;
          created_at?: string;
          completed_at?: string | null;
        };
        Relationships: [];
      };
      pv_product_document_jobs: {
        Row: {
          id: string;
          organization_id: string;
          product_id: string;
          document_id: string;
          document_version_id: string;
          status: string;
          job_type: string;
          idempotency_key: string;
          attempt_count: number;
          worker_id: string | null;
          started_at: string | null;
          completed_at: string | null;
          error_code: string | null;
          error_message: string | null;
          processing_version: string;
          data: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          organization_id: string;
          product_id: string;
          document_id: string;
          document_version_id: string;
          status?: string;
          job_type?: string;
          idempotency_key: string;
          attempt_count?: number;
          worker_id?: string | null;
          started_at?: string | null;
          completed_at?: string | null;
          error_code?: string | null;
          error_message?: string | null;
          processing_version?: string;
          data?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          status?: string;
          worker_id?: string | null;
          attempt_count?: number;
          started_at?: string | null;
          completed_at?: string | null;
          error_code?: string | null;
          error_message?: string | null;
          data?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      pv_product_document_extractions: {
        Row: {
          id: string;
          organization_id: string;
          product_id: string;
          document_id: string;
          document_version_id: string;
          category: string;
          extracted_fields: Json;
          conflicts: Json;
          extracted_text: string | null;
          extraction_status: string;
          source_page_count: number | null;
          extracted_page_count: number | null;
          ai_model: string | null;
          prompt_version: string | null;
          confidence: number | null;
          content_hash: string | null;
          review_status: string;
          reviewer_id: string | null;
          reviewed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          organization_id: string;
          product_id: string;
          document_id: string;
          document_version_id: string;
          category: string;
          extracted_fields?: Json;
          conflicts?: Json;
          extracted_text?: string | null;
          extraction_status?: string;
          source_page_count?: number | null;
          extracted_page_count?: number | null;
          ai_model?: string | null;
          prompt_version?: string | null;
          confidence?: number | null;
          content_hash?: string | null;
          review_status?: string;
          reviewer_id?: string | null;
          reviewed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          extracted_fields?: Json;
          conflicts?: Json;
          extracted_text?: string | null;
          extraction_status?: string;
          source_page_count?: number | null;
          extracted_page_count?: number | null;
          ai_model?: string | null;
          prompt_version?: string | null;
          confidence?: number | null;
          review_status?: string;
          reviewer_id?: string | null;
          reviewed_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      pv_safety_candidates: {
        Row: {
          id: string;
          organization_id: string;
          product_id: string | null;
          document_id: string | null;
          document_version_id: string | null;
          chunk_id: string | null;
          source_type: string;
          finding: string;
          source_excerpt: string | null;
          page_number: number | null;
          section_reference: string | null;
          candidate_status: string;
          priority: string | null;
          reviewer_id: string | null;
          assigned_reviewer_id: string | null;
          reviewer_note: string | null;
          reviewed_at: string | null;
          confidence: number | null;
          ai_model: string | null;
          deduplication_hash: string | null;
          source_reference: Json;
          existing_signal_id: string | null;
          data: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          organization_id: string;
          product_id?: string | null;
          document_id?: string | null;
          document_version_id?: string | null;
          chunk_id?: string | null;
          source_type?: string;
          finding: string;
          source_excerpt?: string | null;
          page_number?: number | null;
          section_reference?: string | null;
          candidate_status?: string;
          priority?: string | null;
          reviewer_id?: string | null;
          assigned_reviewer_id?: string | null;
          reviewer_note?: string | null;
          reviewed_at?: string | null;
          confidence?: number | null;
          ai_model?: string | null;
          deduplication_hash?: string | null;
          source_reference?: Json;
          existing_signal_id?: string | null;
          data?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          candidate_status?: string;
          priority?: string | null;
          assigned_reviewer_id?: string | null;
          reviewer_id?: string | null;
          reviewer_note?: string | null;
          reviewed_at?: string | null;
          existing_signal_id?: string | null;
          source_reference?: Json;
          data?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      pv_psur_drafts: {
        Row: {
          created_at: string;
          data: Json;
          id: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          data: Json;
          id: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          data?: Json;
          id?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      pv_pms_referrals: {
        Row: {
          created_at: string;
          data: Json;
          id: string;
        };
        Insert: {
          created_at?: string;
          data: Json;
          id: string;
        };
        Update: {
          created_at?: string;
          data?: Json;
          id?: string;
        };
        Relationships: [];
      };
      organizations: {
        Row: {
          created_at: string;
          id: string;
          invite_code: string;
          name: string;
          slug: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          invite_code: string;
          name: string;
          slug: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          invite_code?: string;
          name?: string;
          slug?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          created_at: string;
          email: string | null;
          full_name: string | null;
          id: string;
          job_title: string | null;
          organization_id: string;
          phone: string | null;
          role: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          email?: string | null;
          full_name?: string | null;
          id?: string;
          job_title?: string | null;
          organization_id: string;
          phone?: string | null;
          role: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          email?: string | null;
          full_name?: string | null;
          id?: string;
          job_title?: string | null;
          organization_id?: string;
          phone?: string | null;
          role?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      issue_organization_invite: { Args: { p_email: string; p_role: string }; Returns: string };
      revoke_organization_invites: { Args: { p_email: string }; Returns: number };
      public_reporting_organization: { Args: { p_slug: string }; Returns: Json };
      public_reporting_products: { Args: { p_slug: string }; Returns: Json };
      public_reporting_submit: { Args: { p_slug: string; p_detail: Json }; Returns: string };
      apply_product_document_proposals: { Args: { p_items: Json; p_reason?: string | null }; Returns: Json }

      apply_product_document_proposal: {
        Args: { p_proposal_id: string; p_action: string; p_expected_current_value: Json; p_edited_value?: Json | null; p_reason?: string | null; p_period_start?: string | null; p_period_end?: string | null }
        Returns: Json
      }

      review_product_document_field: {
        Args: {
          p_extraction_id: string;
          p_field_key: string;
          p_action: string;
          p_approved_value?: Json;
          p_reason?: string;
        };
        Returns: undefined;
      };
      sync_pv_psur_schedule: {
        Args: { p_product_id: string };
        Returns: undefined;
      };
      enqueue_product_document_processing: {
        Args: { p_document_id: string; p_version_id: string };
        Returns: undefined;
      };
      complete_product_document_version: {
        Args: { p_document_id: string; p_version_id: string };
        Returns: undefined;
      };
      cancel_product_document_upload: {
        Args: { p_document_id: string; p_version_id: string };
        Returns: undefined;
      };
      pv_assess_causality: {
        Args: {
          p_case: string;
          p_product: string;
          p_reaction: string;
          p_category: string;
          p_rationale: string;
          p_version: string;
        };
        Returns: undefined;
      };
      pv_close_case: {
        Args: { p_case: string; p_reason: string; p_password: string };
        Returns: Json;
      };
      pv_create_case: { Args: { p_data: Json }; Returns: string };
      pv_find_drug_terms: {
        Args: { p_name: string };
        Returns: Database["public"]["Tables"]["pv_dictionary_terms"]["Row"][];
      };
      pv_decide_coding: {
        Args: { p_case: string; p_id: string; p_status: string; p_reason: string };
        Returns: Json;
      };
      get_organization_invite_code: {
        Args: Record<PropertyKey, never>;
        Returns: string;
      };
      delete_my_organization: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      save_e2b_c17_recommendation: {
        Args: {
          p_assessment: Json;
          p_assessment_id: string;
          p_case_id: string;
          p_job_id: string;
          p_supersedes_id?: string | null;
        };
        Returns: Json;
      };
      finalize_e2b_c17_assessment: {
        Args: {
          p_assessment_id: string;
          p_decision: string;
          p_rationale: string;
        };
        Returns: Json;
      };
      finalize_e2b_c17_assessments_bulk: {
        Args: {
          p_assessment_ids: string[];
          p_decision: string;
          p_rationale: string;
        };
        Returns: Json;
      };
      save_e2b_c17_rule: {
        Args: {
          p_note?: string | null;
          p_rule: Json;
        };
        Returns: Json;
      };
      finalize_e2b_c17_as_recommended: {
        Args: {
          p_assessment_ids: string[];
          p_rationale: string;
        };
        Returns: Json;
      };
      psur_set_v4_prefill: {
        Args: {
          p_document_id: string;
          p_prefill: Json;
        };
        Returns: Json;
      };
      save_e2b_c17_ai_assessment: {
        Args: {
          p_ai_assessment_id: string;
          p_case_id: string;
          p_data: Json;
          p_input_snapshot_hash: string;
          p_input_version: string;
          p_model: string | null;
          p_model_version: string | null;
          p_prompt_version: string;
          p_provider: string;
          p_regulatory_assessment_id: string | null;
          p_rule_id: string;
          p_rule_version: string;
          p_status: string;
        };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
