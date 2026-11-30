// Module manifest: one entry registers a whole management system (tile, API, permissions, chat scope, AI tools).
const def = (id, icon, name, cat, desc, statuses, customer = false) => ({ id, page: `/#/modules/${id}`, icon, name, cat, desc, statuses, customer });
export const MODULES = [
  def('crm','🤝','CRM','Customer','Leads, cases, pipelines',['New','Contacted','Won'],true),
  def('dms','🗂️','Documents','Documents','Files, versions, AI filing',['Draft','Review','Approved']),
  def('hotel','🏨','Hotel','Hospitality','Rooms, bookings, folios',['Booked','Checked-in','Checked-out'],true),
  def('hosp','🏥','Hospital','Healthcare','Patients, beds, visits',['Registered','Admitted','Discharged'],true),
  def('pharm','💊','Pharmacy','Healthcare','Dispensing, expiry',['In stock','Low','Restocked']),
  def('lib','📚','Library','Education','Catalogue, loans',['Available','On loan','Returned'],true),
  def('lms','🎓','Learning','Education','Courses, quizzes',['Draft','Live','Completed'],true),
  def('sis','🏫','School','Education','Admissions, results',['Applied','Enrolled','Graduated']),
  def('cms','📰','Content','Content','Pages, media, SEO',['Draft','Scheduled','Published']),
  def('pos','🛒','Supermarket','Retail','Sales, barcodes',['Open','Paid','Receipted']),
  def('rest','🍽️','Restaurant','Hospitality','Tables, kitchen',['Placed','Cooking','Served'],true),
  def('inv','📦','Inventory','Retail','Stock, transfers',['Ordered','Received','Counted']),
  def('hr','👥','HR & Payroll','People','Staff, leave, pay',['Onboarding','Active','Promoted']),
  def('fin','💰','Accounting','Finance','Ledger, invoices',['Draft','Sent','Paid']),
  def('pm','📋','Projects','Operations','Tasks, boards',['To do','Doing','Done']),
  def('help','🎧','Helpdesk','Customer','Tickets, SLAs',['Open','Pending','Solved'],true),
  def('evt','🎟️','Events','Operations','Tickets, check-in',['Planned','On sale','Held'],true),
  def('re','🏠','Real Estate','Operations','Leases, rent',['Vacant','Leased','Renewed']),
  def('fleet','🚚','Fleet','Operations','Trips, tracking',['Scheduled','En route','Delivered']),
  def('mfg','🏭','Manufacturing','Operations','Work orders, QC',['Planned','Running','Passed']),
  def('mem','🤲','Membership','People','Members, giving',['Prospect','Member','Champion']),
  def('estate','🏘️','Estate Management','Property','Residents, levies, gate, facilities',['Open','In progress','Closed'],true),
];
export const byId = Object.fromEntries(MODULES.map(m => [m.id, m]));
