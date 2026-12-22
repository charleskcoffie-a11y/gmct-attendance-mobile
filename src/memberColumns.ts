// The only member details this app loads. Addresses and dates of birth stay in the
// management system, so never select('*') from members here.
export const MEMBER_COLUMNS =
  'id, name, email, class_number, member_number, phone, day_born, active, is_active:active, dev_fund_pledge, created_at';
