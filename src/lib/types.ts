export type OrderStatus = "pending" | "awaiting_confirmation" | "confirmed" | "cancelled" | "failed";
export const ORDER_STATUSES: OrderStatus[] = ["pending", "awaiting_confirmation", "confirmed", "cancelled", "failed"];

export type LeadStatus = "new" | "contacted" | "in_conversation" | "converted" | "lost" | "failed";
export const LEAD_STATUSES: LeadStatus[] = ["new", "contacted", "in_conversation", "converted", "lost", "failed"];
export type LeadSource = "api" | "whatsapp_ad" | "whatsapp_inbound";

export interface Seller {
  id: string;
  owner_id: string;
  store_name: string;
  store_description: string;
  agent_instructions: string;
  currency: string;
  default_country_code: string | null;
  ai_handle_inbound: boolean;
  ai_voice_replies: "off" | "auto";
  ai_voice_name: string;
  wa_phone_number_id: string | null;
  wa_business_account_id: string | null;
  wa_access_token_enc: string | null;
  wa_app_secret_enc: string | null;
  wa_verify_token: string;
  wa_display_phone_number: string | null;
  wa_verified_name: string | null;
  wa_connected_at: string | null;
  wa_order_template_name: string;
  wa_order_template_language: string;
  wa_lead_template_name: string;
  wa_lead_template_language: string;
  status_webhook_url: string | null;
  status_webhook_secret: string;
  api_key_prefix: string | null;
  api_key_created_at: string | null;
  suspended: boolean;
  created_at: string;
}

export interface Product {
  id: string;
  seller_id: string;
  name: string;
  sku: string | null;
  price: number | null;
  description: string;
  active: boolean;
  created_at: string;
}

export interface ProductImage {
  id: string;
  product_id: string;
  seller_id: string;
  storage_path: string;
  position: number;
  created_at: string;
}

export interface Conversation {
  id: string;
  seller_id: string;
  customer_phone: string;
  customer_name: string | null;
  ai_paused: boolean;
  needs_attention: boolean;
  attention_reason: string | null;
  last_customer_message_at: string | null;
  last_message_at: string | null;
  created_at: string;
}

export interface AdReferral {
  source_url?: string;
  source_id?: string;
  source_type?: string;
  headline?: string;
  body?: string;
  media_type?: string;
  ctwa_clid?: string;
}

export interface Lead {
  id: string;
  seller_id: string;
  conversation_id: string;
  external_id: string | null;
  customer_name: string | null;
  customer_phone: string;
  product_interest: string | null;
  product_id: string | null;
  source: LeadSource;
  ad_referral: AdReferral | null;
  extra: Record<string, unknown> | null;
  notes: string | null;
  status: LeadStatus;
  status_reason: string | null;
  order_id: string | null;
  contacted_at: string | null;
  converted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrderItem {
  id: string;
  order_id: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  unit_price: number | null;
}

export interface Order {
  id: string;
  seller_id: string;
  conversation_id: string;
  lead_id: string | null;
  source: "api" | "whatsapp_agent";
  external_id: string | null;
  customer_name: string;
  customer_address: string;
  customer_phone: string;
  customer_phone_raw: string;
  note: string | null;
  currency: string;
  total: number | null;
  status: OrderStatus;
  status_reason: string | null;
  confirmation_sent_at: string | null;
  confirmed_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
}

export type MediaType = "audio" | "image" | "video" | "document" | "sticker";

export interface Message {
  id: string;
  conversation_id: string;
  seller_id: string;
  order_id: string | null;
  lead_id: string | null;
  direction: "inbound" | "outbound";
  sender: "customer" | "ai" | "seller" | "system";
  body: string;
  wa_message_id: string | null;
  wa_status: string | null;
  error: string | null;
  media_url: string | null;     // public URL (product photos sent by the AI)
  media_type: MediaType | null;
  media_path: string | null;    // private conversation-media bucket
  media_mime: string | null;
  media_filename: string | null;
  media_size: number | null;
  transcript: string | null;    // voice note transcript / photo description
  created_at: string;
}

export interface WebhookDelivery {
  id: string;
  seller_id: string;
  order_id: string | null;
  event: string;
  url: string;
  attempts: number;
  status_code: number | null;
  response_body: string | null;
  error: string | null;
  delivered_at: string | null;
  next_retry_at: string | null;
  created_at: string;
}
