CREATE TABLE "daily_cash_counts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"counted_pesewas" bigint NOT NULL,
	"expected_pesewas" bigint NOT NULL,
	"difference_pesewas" bigint NOT NULL,
	"counted_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_cash_counts_counted_check" CHECK ("daily_cash_counts"."counted_pesewas" >= 0)
);
--> statement-breakpoint
ALTER TABLE "daily_cash_counts" ADD CONSTRAINT "daily_cash_counts_branch_organization_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branches"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_cash_counts" ADD CONSTRAINT "daily_cash_counts_counted_by_organization_fk" FOREIGN KEY ("counted_by","organization_id") REFERENCES "public"."users"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "daily_cash_counts_branch_date_unique" ON "daily_cash_counts" USING btree ("branch_id","business_date");