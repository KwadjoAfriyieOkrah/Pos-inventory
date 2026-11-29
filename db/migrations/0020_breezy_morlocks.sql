CREATE TABLE "sale_money_backs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"method" text NOT NULL,
	"amount_pesewas" bigint NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"recorded_by" uuid NOT NULL,
	"match_status" text NOT NULL,
	"flag_reason" text,
	"sale_id" uuid,
	"void_id" uuid,
	"medicine_id" uuid,
	"original_reference" text,
	"refund_reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sale_money_backs_method_check" CHECK ("sale_money_backs"."method" in ('cash', 'momo')),
	CONSTRAINT "sale_money_backs_match_status_check" CHECK ("sale_money_backs"."match_status" in ('matched', 'flagged')),
	CONSTRAINT "sale_money_backs_amount_check" CHECK ("sale_money_backs"."amount_pesewas" > 0),
	CONSTRAINT "sale_money_backs_cash_references_check" CHECK ("sale_money_backs"."method" <> 'cash' or ("sale_money_backs"."original_reference" is null and "sale_money_backs"."refund_reference" is null)),
	CONSTRAINT "sale_money_backs_momo_references_check" CHECK ("sale_money_backs"."method" <> 'momo' or ("sale_money_backs"."original_reference" is not null and "sale_money_backs"."refund_reference" is not null)),
	CONSTRAINT "sale_money_backs_matched_check" CHECK ("sale_money_backs"."match_status" <> 'matched' or ("sale_money_backs"."sale_id" is not null and "sale_money_backs"."void_id" is not null and "sale_money_backs"."medicine_id" is not null and "sale_money_backs"."flag_reason" is null)),
	CONSTRAINT "sale_money_backs_flagged_check" CHECK ("sale_money_backs"."match_status" <> 'flagged' or ("sale_money_backs"."sale_id" is null and "sale_money_backs"."void_id" is null and "sale_money_backs"."medicine_id" is null and "sale_money_backs"."flag_reason" is not null and length("sale_money_backs"."flag_reason") between 5 and 200))
);
--> statement-breakpoint
ALTER TABLE "sale_money_backs" ADD CONSTRAINT "sale_money_backs_branch_organization_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branches"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_money_backs" ADD CONSTRAINT "sale_money_backs_recorded_by_organization_fk" FOREIGN KEY ("recorded_by","organization_id") REFERENCES "public"."users"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_money_backs" ADD CONSTRAINT "sale_money_backs_sale_branch_fk" FOREIGN KEY ("sale_id","branch_id") REFERENCES "public"."sales"("id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_money_backs" ADD CONSTRAINT "sale_money_backs_void_branch_fk" FOREIGN KEY ("void_id","branch_id") REFERENCES "public"."sale_voids"("id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_money_backs" ADD CONSTRAINT "sale_money_backs_medicine_organization_fk" FOREIGN KEY ("medicine_id","organization_id") REFERENCES "public"."medicines"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sale_money_backs_void_unique" ON "sale_money_backs" USING btree ("void_id") WHERE "sale_money_backs"."void_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "sale_money_backs_momo_refund_unique" ON "sale_money_backs" USING btree ("branch_id","refund_reference") WHERE "sale_money_backs"."refund_reference" is not null;