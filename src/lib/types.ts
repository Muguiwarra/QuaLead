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
  handoff_message: string;  // sent after the AI's last reply when the conversation is handed to the team
  confirmation_attempts: number;  // times the AI asks to confirm an order once everything is collected (1–5)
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
  info_collected: number;   // required fields with a value
  info_required: number;    // active required fields of the store
  is_hot: boolean;          // every required field collected
  hot_at: string | null;
  hot_handoff_at: string | null;  // handoff message sent for the current hot state
  confirmation_asks: number;      // times the AI asked to confirm the pending order since it arrived
  created_at: string;
}

export type FieldType = "text" | "number" | "date" | "choice" | "image" | "phone";
export const FIELD_TYPES: FieldType[] = ["text", "phone", "number", "date", "choice", "image"];

/** Information the store wants the AI to collect from customers. */
export interface CollectionField {
  id: string;
  seller_id: string;
  label: string;
  description: string;
  type: FieldType;
  options: string[];
  required: boolean;
  active: boolean;
  position: number;
  /** Shopify property name (or $customer_name, $city, $address, $items) that fills this field, and the name used when writing it back. */
  shopify_key: string | null;
  created_at: string;
}

/** A collected value. Images point to the customer's photo message. */
export interface ConversationAttribute {
  id: string;
  conversation_id: string;
  seller_id: string;
  field_id: string;
  value: string | null;
  message_id: string | null;
  image_url: string | null;   // photo given as a link (e.g. uploaded on the Shopify order)
  source: "ai" | "seller" | "shopify";
  created_at: string;
  updated_at: string;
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
  properties: OrderProperty[];  // personalization (Shopify line item properties)
}

/** A name/value pair: Shopify line item property or order attribute. */
export interface OrderProperty {
  name: string;
  value: string;
}

export interface Order {
  id: string;
  seller_id: string;
  conversation_id: string;
  lead_id: string | null;
  source: "api" | "whatsapp_agent" | "shopify";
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
  attributes: OrderProperty[];  // order-level attributes (Shopify note attributes)
  shopify_order_id: string | null;
  shopify_order_name: string | null;
  shopify_sync_error: string | null;
  shopify_synced_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Where an order or lead came from, as shown to sellers (and tagged on Shopify). */
export type Channel = "whatsapp" | "form";

export const orderChannel = (o: Pick<Order, "source">): Channel => (o.source === "whatsapp_agent" ? "whatsapp" : "form");
export const leadChannel = (l: Pick<Lead, "source">): Channel => (l.source === "api" ? "form" : "whatsapp");

export interface ShopifyConnection {
  seller_id: string;
  shop_domain: string;
  shop_name: string | null;
  shop_currency: string | null;
  access_token_enc: string;
  access_token_expires_at: string | null;
  refresh_token_enc: string | null;
  refresh_token_expires_at: string | null;
  scopes: string | null;
  import_orders: boolean;
  export_orders: boolean;
  last_error: string | null;
  last_error_at: string | null;
  connected_at: string;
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
