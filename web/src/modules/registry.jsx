import React from 'react';
import CrmPage, { fields as crmFields } from './crm.jsx';
import DmsPage, { fields as dmsFields } from './dms.jsx';
import HotelPage, { fields as hotelFields } from './hotel.jsx';
import HospitalPage, { fields as hospFields } from './hosp.jsx';
import PharmacyPage, { fields as pharmFields } from './pharm.jsx';
import LibraryPage, { fields as libFields } from './lib.jsx';
import LearningPage, { fields as lmsFields } from './lms.jsx';
import SchoolPage, { fields as sisFields } from './sis.jsx';
import ContentPage, { fields as cmsFields } from './cms.jsx';
import PosPage, { fields as posFields } from './pos.jsx';
import RestaurantPage, { fields as restFields } from './rest.jsx';
import InventoryPage, { fields as invFields } from './inv.jsx';
import PeoplePage, { fields as hrFields } from './hr.jsx';
import AccountingPage, { fields as finFields } from './fin.jsx';
import ProjectsPage, { fields as pmFields } from './pm.jsx';
import HelpdeskPage, { fields as helpFields } from './help.jsx';
import EventsPage, { fields as evtFields } from './evt.jsx';
import RealEstatePage, { fields as reFields } from './re.jsx';
import FleetPage, { fields as fleetFields } from './fleet.jsx';
import ManufacturingPage, { fields as mfgFields } from './mfg.jsx';
import MembershipPage, { fields as memFields } from './mem.jsx';
import EstatePage, { fields as estateFields } from './estate.jsx';

const pages = {
  crm: CrmPage, dms: DmsPage, hotel: HotelPage, hosp: HospitalPage, pharm: PharmacyPage, lib: LibraryPage,
  lms: LearningPage, sis: SchoolPage, cms: ContentPage, pos: PosPage, rest: RestaurantPage, inv: InventoryPage,
  hr: PeoplePage, fin: AccountingPage, pm: ProjectsPage, help: HelpdeskPage, evt: EventsPage, re: RealEstatePage,
  fleet: FleetPage, mfg: ManufacturingPage, mem: MembershipPage, estate: EstatePage,
};

export const moduleKinds = {
  crm: crmFields, dms: dmsFields, hotel: hotelFields, hosp: hospFields, pharm: pharmFields, lib: libFields,
  lms: lmsFields, sis: sisFields, cms: cmsFields, pos: posFields, rest: restFields, inv: invFields,
  hr: hrFields, fin: finFields, pm: pmFields, help: helpFields, evt: evtFields, re: reFields,
  fleet: fleetFields, mfg: mfgFields, mem: memFields, estate: estateFields,
};

export default function ModulePage({ module, state, can }) {
  const Page = pages[module?.id];
  return Page ? <Page module={module} state={state} can={can} /> : null;
}
