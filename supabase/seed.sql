-- Orbit Retail — Idempotent Seed Script
-- Run AFTER supabase/schema.sql in: Supabase Dashboard -> SQL Editor
-- Populates:
--   - 11 agents reference rows
--   - 30 fictional orders (ORD-10001 to ORD-10030) with user_id = NULL (fail-closed, admin-only until assigned)
--   - 10 associated refund records (REF-50001 to REF-50010)
-- Intentionally seeds ZERO sample tickets and inserts NO fake records into auth.users.

-- =============================================================================
-- 1. Agents (11 reference records)
-- =============================================================================
insert into public.agents (id, name, role_title, specialty, initials) values
  ('AGT-01', 'Priya Nair', 'Senior Support Specialist', 'Order Issues', 'PN'),
  ('AGT-02', 'Arjun Mehta', 'Logistics Coordinator', 'Delivery Issues', 'AM'),
  ('AGT-03', 'Maya Chen', 'Account Access Lead', 'Login Issues', 'MC'),
  ('AGT-04', 'Rohan Kulkarni', 'Payments Specialist', 'Payment Issues', 'RK'),
  ('AGT-05', 'Sofia Alvarez', 'Refund Operations', 'Refund Status', 'SA'),
  ('AGT-06', 'Daniel Brooks', 'Orders & Cancellations', 'Cancellation', 'DB'),
  ('AGT-07', 'Ananya Verma', 'Returns Specialist', 'Return and Replacement', 'AV'),
  ('AGT-08', 'Liam O’Connor', 'Product Quality Lead', 'Product Issues', 'LO'),
  ('AGT-09', 'Kavya Iyer', 'Customer Advocate', 'Others', 'KI'),
  ('AGT-10', 'Noah Patel', 'Support Specialist', 'Delivery Issues', 'NP'),
  ('AGT-11', 'Elena Popov', 'Resolution Lead', 'Refund Status', 'EP')
on conflict (id) do nothing;

-- =============================================================================
-- 2. Orders (30 fictional orders: ORD-10001 .. ORD-10030)
--    user_id is intentionally NULL so unassigned orders remain hidden from all
--    customers under RLS until explicitly linked to real test profiles below.
-- =============================================================================
insert into public.orders (
  order_id, user_id, order_date, delivery_status, delivery_date, payment_status,
  payment_method, total_amount, currency, shipping_city, tracking_number, items
) values
  ('ORD-10001', null, '2026-12-01T10:15:00.000Z', 'Delivered', '2026-12-05T15:30:00.000Z', 'Paid', 'Credit Card (Mock)', 129.99, 'USD', 'Bengaluru', 'TRK-ORB-88401', '[{"sku":"ORB-LAMP-01","name":"Solstice Desk Lamp","quantity":1,"unitPrice":129.99}]'::jsonb),
  ('ORD-10002', null, '2026-12-02T14:22:00.000Z', 'Delayed', null, 'Paid', 'UPI (Mock)', 78.50, 'USD', 'Mumbai', 'TRK-ORB-88402', '[{"sku":"ORB-MUG-04","name":"Ceramic Travel Mug Set","quantity":2,"unitPrice":29.25},{"sku":"ORB-CST-02","name":"Cork Coaster Pack","quantity":1,"unitPrice":20.0}]'::jsonb),
  ('ORD-10003', null, '2026-12-03T09:05:00.000Z', 'Cancelled', null, 'Refunded', 'Debit Card (Mock)', 214.00, 'USD', 'New Delhi', null, '[{"sku":"ORB-KTL-09","name":"Precision Electric Kettle","quantity":1,"unitPrice":214.0}]'::jsonb),
  ('ORD-10004', null, '2026-12-04T16:40:00.000Z', 'Delivered', '2026-12-08T12:10:00.000Z', 'Partially Refunded', 'Credit Card (Mock)', 185.00, 'USD', 'Pune', 'TRK-ORB-88404', '[{"sku":"ORB-BPK-11","name":"Commuter Weatherproof Backpack","quantity":1,"unitPrice":145.0},{"sku":"ORB-PCH-03","name":"Cable Organizer Pouch","quantity":1,"unitPrice":40.0}]'::jsonb),
  ('ORD-10005', null, '2026-12-05T11:30:00.000Z', 'Delivered', '2026-12-09T17:45:00.000Z', 'Paid', 'Credit Card (Mock)', 96.00, 'USD', 'Hyderabad', 'TRK-ORB-88405', '[{"sku":"ORB-HDP-02","name":"Studio Foam Cushion Set","quantity":2,"unitPrice":48.0}]'::jsonb),
  ('ORD-10006', null, '2026-12-06T08:45:00.000Z', 'Shipped', null, 'Paid', 'Net Banking (Mock)', 310.00, 'USD', 'Chennai', 'TRK-ORB-88406', '[{"sku":"ORB-CHR-01","name":"Ergonomic Task Stool","quantity":1,"unitPrice":310.0}]'::jsonb),
  ('ORD-10007', null, '2026-12-07T13:12:00.000Z', 'Processing', null, 'Failed', 'Debit Card (Mock)', 64.00, 'USD', 'Kolkata', null, '[{"sku":"ORB-BTL-07","name":"Insulated Steel Flask 1L","quantity":2,"unitPrice":32.0}]'::jsonb),
  ('ORD-10008', null, '2026-12-08T18:00:00.000Z', 'Out for Delivery', null, 'Paid', 'Credit Card (Mock)', 149.50, 'USD', 'Ahmedabad', 'TRK-ORB-88408', '[{"sku":"ORB-SPK-05","name":"Portable Bluetooth Speaker","quantity":1,"unitPrice":149.5}]'::jsonb),
  ('ORD-10009', null, '2026-12-09T09:20:00.000Z', 'Delivered', '2026-12-13T11:05:00.000Z', 'Paid', 'UPI (Mock)', 245.00, 'USD', 'Jaipur', 'TRK-ORB-88409', '[{"sku":"ORB-BLN-03","name":"Compact Countertop Blender","quantity":1,"unitPrice":245.0}]'::jsonb),
  ('ORD-10010', null, '2026-12-10T12:15:00.000Z', 'Processing', null, 'Paid', 'Credit Card (Mock)', 54.99, 'USD', 'Bengaluru', null, '[{"sku":"ORB-NOT-02","name":"Hardcover Grid Notebook Trio","quantity":1,"unitPrice":54.99}]'::jsonb),
  ('ORD-10011', null, '2026-12-10T17:45:00.000Z', 'Cancelled', null, 'Pending', 'Credit Card (Mock)', 199.00, 'USD', 'Surat', null, '[{"sku":"ORB-VAC-02","name":"Cordless Desk Vacuum","quantity":1,"unitPrice":199.0}]'::jsonb),
  ('ORD-10012', null, '2026-12-11T07:50:00.000Z', 'Delayed', null, 'Paid', 'Wallet (Mock)', 89.00, 'USD', 'Kochi', 'TRK-ORB-88412', '[{"sku":"ORB-THW-08","name":"Woven Cotton Throw Blanket","quantity":1,"unitPrice":89.0}]'::jsonb),
  ('ORD-10013', null, '2026-12-11T15:30:00.000Z', 'Delivered', '2026-12-15T14:20:00.000Z', 'Paid', 'Credit Card (Mock)', 420.00, 'USD', 'Mumbai', 'TRK-ORB-88413', '[{"sku":"ORB-MON-04","name":"Ultrawide Monitor Stand","quantity":2,"unitPrice":210.0}]'::jsonb),
  ('ORD-10014', null, '2026-12-12T11:00:00.000Z', 'Delivered', '2026-12-16T09:50:00.000Z', 'Refunded', 'Debit Card (Mock)', 112.00, 'USD', 'Chandigarh', 'TRK-ORB-88414', '[{"sku":"ORB-PAN-06","name":"Cast Iron Skillet 10-inch","quantity":1,"unitPrice":112.0}]'::jsonb),
  ('ORD-10015', null, '2026-12-12T19:10:00.000Z', 'Shipped', null, 'Paid', 'UPI (Mock)', 72.00, 'USD', 'Indore', 'TRK-ORB-88415', '[{"sku":"ORB-LGT-12","name":"Warm LED Strip Kit","quantity":2,"unitPrice":36.0}]'::jsonb),
  ('ORD-10016', null, '2026-12-13T08:30:00.000Z', 'Processing', null, 'Pending', 'Net Banking (Mock)', 168.00, 'USD', 'Lucknow', null, '[{"sku":"ORB-KBD-01","name":"Low-Profile Mechanical Keyboard","quantity":1,"unitPrice":168.0}]'::jsonb),
  ('ORD-10017', null, '2026-12-13T16:25:00.000Z', 'Delivered', '2026-12-17T13:10:00.000Z', 'Paid', 'Credit Card (Mock)', 63.00, 'USD', 'Nagpur', 'TRK-ORB-88417', '[{"sku":"ORB-PLT-05","name":"Stoneware Dinner Plates (Set of 4)","quantity":1,"unitPrice":63.0}]'::jsonb),
  ('ORD-10018', null, '2026-12-14T10:40:00.000Z', 'Cancelled', null, 'Partially Refunded', 'Credit Card (Mock)', 140.00, 'USD', 'Bengaluru', null, '[{"sku":"ORB-MAT-03","name":"Natural Cork Yoga Mat","quantity":2,"unitPrice":70.0}]'::jsonb),
  ('ORD-10019', null, '2026-12-14T14:05:00.000Z', 'Out for Delivery', null, 'Paid', 'Debit Card (Mock)', 279.99, 'USD', 'New Delhi', 'TRK-ORB-88419', '[{"sku":"ORB-COF-02","name":"Burr Coffee Grinder Pro","quantity":1,"unitPrice":279.99}]'::jsonb),
  ('ORD-10020', null, '2026-12-15T09:15:00.000Z', 'Delivered', '2026-12-18T11:45:00.000Z', 'Paid', 'Credit Card (Mock)', 45.00, 'USD', 'Pune', 'TRK-ORB-88420', '[{"sku":"ORB-CAP-09","name":"Merino Knit Beanie","quantity":1,"unitPrice":45.0}]'::jsonb),
  ('ORD-10021', null, '2026-12-15T13:55:00.000Z', 'Shipped', null, 'Paid', 'Wallet (Mock)', 134.00, 'USD', 'Bhopal', 'TRK-ORB-88421', '[{"sku":"ORB-RUG-03","name":"Flatweave Cotton Runner","quantity":1,"unitPrice":134.0}]'::jsonb),
  ('ORD-10022', null, '2026-12-15T20:10:00.000Z', 'Processing', null, 'Failed', 'Credit Card (Mock)', 355.00, 'USD', 'Hyderabad', null, '[{"sku":"ORB-AIR-01","name":"Compact Air Purifier","quantity":1,"unitPrice":355.0}]'::jsonb),
  ('ORD-10023', null, '2026-12-16T08:00:00.000Z', 'Delayed', null, 'Paid', 'UPI (Mock)', 92.00, 'USD', 'Noida', 'TRK-ORB-88423', '[{"sku":"ORB-PLW-04","name":"Memory Foam Pillow Duo","quantity":1,"unitPrice":92.0}]'::jsonb),
  ('ORD-10024', null, '2026-12-16T12:30:00.000Z', 'Delivered', '2026-12-18T16:15:00.000Z', 'Refunded', 'UPI (Mock)', 58.00, 'USD', 'Gurugram', 'TRK-ORB-88424', '[{"sku":"ORB-GLS-06","name":"Double-Wall Glass Tumblers","quantity":1,"unitPrice":58.0}]'::jsonb),
  ('ORD-10025', null, '2026-12-16T17:20:00.000Z', 'Shipped', null, 'Paid', 'Credit Card (Mock)', 175.00, 'USD', 'Vadodara', 'TRK-ORB-88425', '[{"sku":"ORB-TOTE-01","name":"Waxed Canvas Weekender","quantity":1,"unitPrice":175.0}]'::jsonb),
  ('ORD-10026', null, '2026-12-17T09:40:00.000Z', 'Processing', null, 'Paid', 'Debit Card (Mock)', 84.00, 'USD', 'Coimbatore', null, '[{"sku":"ORB-TOW-03","name":"Organic Bath Towel Set","quantity":1,"unitPrice":84.0}]'::jsonb),
  ('ORD-10027', null, '2026-12-17T15:00:00.000Z', 'Delivered', '2026-12-19T01:30:00.000Z', 'Paid', 'Credit Card (Mock)', 229.00, 'USD', 'Chennai', 'TRK-ORB-88427', '[{"sku":"ORB-CAM-02","name":"Smart Indoor Camera","quantity":1,"unitPrice":229.0}]'::jsonb),
  ('ORD-10028', null, '2026-12-17T18:50:00.000Z', 'Cancelled', null, 'Paid', 'Credit Card (Mock)', 109.00, 'USD', 'Mysuru', null, '[{"sku":"ORB-CLK-05","name":"Minimalist Wall Clock","quantity":1,"unitPrice":109.0}]'::jsonb),
  ('ORD-10029', null, '2026-12-18T10:05:00.000Z', 'Processing', null, 'Paid', 'UPI (Mock)', 66.00, 'USD', 'Visakhapatnam', null, '[{"sku":"ORB-JAR-08","name":"Airtight Pantry Canister Set","quantity":1,"unitPrice":66.0}]'::jsonb),
  ('ORD-10030', null, '2026-12-18T14:40:00.000Z', 'Shipped', null, 'Paid', 'Credit Card (Mock)', 194.50, 'USD', 'Thiruvananthapuram', 'TRK-ORB-88430', '[{"sku":"ORB-CHR-06","name":"Foldable Reading Chair","quantity":1,"unitPrice":194.5}]'::jsonb)
on conflict (order_id) do nothing;

-- =============================================================================
-- 3. Refunds (10 refund records attached to orders)
-- =============================================================================
insert into public.refunds (
  id, order_id, status, amount, method, initiated_at, updated_at, expected_by, reason
) values
  ('REF-50001', 'ORD-10003', 'Completed', 214.00, 'Original Debit Card', '2026-12-04T11:00:00.000Z', '2026-12-07T09:20:00.000Z', '2026-12-09T00:00:00.000Z', 'Customer cancelled prior to dispatch'),
  ('REF-50002', 'ORD-10004', 'Processing', 40.00, 'Original Credit Card', '2026-12-10T08:15:00.000Z', '2026-12-16T14:40:00.000Z', '2026-12-22T00:00:00.000Z', 'Damaged organizer pouch returned'),
  ('REF-50003', 'ORD-10005', 'Rejected', 96.00, 'Original Credit Card', '2026-12-11T10:00:00.000Z', '2026-12-14T16:30:00.000Z', null, 'Returned outside eligible condition criteria'),
  ('REF-50004', 'ORD-10009', 'Not Initiated', 245.00, 'Original UPI Account', null, '2026-12-15T10:00:00.000Z', null, 'Awaiting item inspection approval'),
  ('REF-50005', 'ORD-10011', 'Processing', 199.00, 'Original Credit Card', '2026-12-11T09:00:00.000Z', '2026-12-17T12:00:00.000Z', '2026-12-23T00:00:00.000Z', 'Duplicate order cancelled'),
  ('REF-50006', 'ORD-10014', 'Completed', 112.00, 'Original Debit Card', '2026-12-16T14:00:00.000Z', '2026-12-18T08:00:00.000Z', '2026-12-18T00:00:00.000Z', 'Arrived with handle crack'),
  ('REF-50007', 'ORD-10018', 'Processing', 70.00, 'Original Credit Card', '2026-12-15T11:30:00.000Z', '2026-12-18T09:10:00.000Z', '2026-12-24T00:00:00.000Z', 'One unit cancelled before shipment'),
  ('REF-50008', 'ORD-10020', 'Not Initiated', 45.00, 'Original Credit Card', null, '2026-12-18T12:00:00.000Z', null, 'Size exchange requested'),
  ('REF-50009', 'ORD-10024', 'Completed', 58.00, 'Original UPI Account', '2026-12-18T17:00:00.000Z', '2026-12-19T02:15:00.000Z', '2026-12-19T00:00:00.000Z', 'Broken tumbler during transit'),
  ('REF-50010', 'ORD-10028', 'Processing', 109.00, 'Original Credit Card', '2026-12-18T06:00:00.000Z', '2026-12-19T01:00:00.000Z', '2026-12-25T00:00:00.000Z', 'Cancelled by customer request')
on conflict do nothing;

-- =============================================================================
-- 4. Safe Optional Assignment of Fictional Sample Orders to Existing Test Users
--    - Does NOT insert into auth.users.
--    - Only assigns orders where user_id IS NULL (never overwrites existing ownership).
--    - Defaults to '' (no-op) so accidental runs assign nothing.
--
--    To assign sample orders after your test customers sign up:
--      1. Set v_customer_1_email and v_customer_2_email below to real registered emails
--         (e.g., customer accounts with role = 'customer' in public.profiles).
--      2. Re-run just this DO block in Supabase Dashboard -> SQL Editor.
--         - ORD-10001 .. ORD-10015 -> Customer 1 (includes 6 refund records)
--         - ORD-10016 .. ORD-10030 -> Customer 2 (includes 4 refund records)
-- =============================================================================
do $$
declare
  v_customer_1_email text := ''; -- <-- e.g. 'yourname+cust1@gmail.com'
  v_customer_2_email text := ''; -- <-- e.g. 'yourname+cust2@gmail.com'
  v_cust1_id uuid;
  v_cust2_id uuid;
  v_updated_count integer;
begin
  if pg_catalog.btrim(v_customer_1_email) <> '' then
    select p.id into v_cust1_id
    from public.profiles p
    where pg_catalog.lower(p.email) = pg_catalog.lower(pg_catalog.btrim(v_customer_1_email))
      and p.role = 'customer';

    if v_cust1_id is not null then
      update public.orders
      set user_id = v_cust1_id
      where user_id is null
        and order_id between 'ORD-10001' and 'ORD-10015';
      get diagnostics v_updated_count = row_count;
      raise notice 'Assigned % unassigned order(s) (ORD-10001..ORD-10015) to Customer 1 (%).',
        v_updated_count, v_cust1_id;
    else
      raise notice 'Skipped Customer 1 assignment: no customer profile found for "%".', v_customer_1_email;
    end if;
  end if;

  if pg_catalog.btrim(v_customer_2_email) <> '' then
    select p.id into v_cust2_id
    from public.profiles p
    where pg_catalog.lower(p.email) = pg_catalog.lower(pg_catalog.btrim(v_customer_2_email))
      and p.role = 'customer';

    if v_cust2_id is not null then
      update public.orders
      set user_id = v_cust2_id
      where user_id is null
        and order_id between 'ORD-10016' and 'ORD-10030';
      get diagnostics v_updated_count = row_count;
      raise notice 'Assigned % unassigned order(s) (ORD-10016..ORD-10030) to Customer 2 (%).',
        v_updated_count, v_cust2_id;
    else
      raise notice 'Skipped Customer 2 assignment: no customer profile found for "%".', v_customer_2_email;
    end if;
  end if;
end $$;

-- Alternative direct UUID assignment template (uncomment to assign specific orders by UUID):
-- update public.orders
-- set user_id = '<CUSTOMER_1_PROFILE_UUID>'::uuid
-- where user_id is null and order_id in ('ORD-10001', 'ORD-10002', 'ORD-10004');
