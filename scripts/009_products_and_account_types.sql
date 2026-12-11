-- Products & prices catalog + account type / actual subscription cost on accounts.
-- Run once in the Supabase SQL editor.

CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  product_type TEXT NOT NULL DEFAULT 'shared' CHECK (product_type IN ('private', 'shared')),
  sale_price NUMERIC(12,2) NOT NULL DEFAULT 0,   -- سعر البيع
  account_cost NUMERIC(12,2) NOT NULL DEFAULT 0, -- تكلفة الحساب
  seats INTEGER NOT NULL DEFAULT 1 CHECK (seats >= 1), -- المقاعد
  duration_days INTEGER NOT NULL DEFAULT 30 CHECK (duration_days >= 1), -- المدة (يوم)
  is_active BOOLEAN NOT NULL DEFAULT true,       -- الحالة
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can manage products" ON public.products;
CREATE POLICY "Admins can manage products"
  ON public.products FOR ALL
  USING (auth.uid() IN (SELECT id FROM public.admins))
  WITH CHECK (auth.uid() IN (SELECT id FROM public.admins));

DROP TRIGGER IF EXISTS update_products_updated_at ON public.products;
CREATE TRIGGER update_products_updated_at BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Account type (links to a product) and the real cost of the subscription
ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS actual_subscription_cost NUMERIC(12,2);

CREATE INDEX IF NOT EXISTS idx_accounts_product_id ON public.accounts(product_id);
