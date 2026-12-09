import { Emitter } from './util.js';

/** Shared application state. Events: 'project' (project edited/replaced), 'cards' (card data reloaded). */
export const app = {
  project: null,       // the working project (templates, settings, assets)
  published: null,     // what the site ships (project.json / project.enc.json / built-in default)
  hasLocal: false,     // true when this browser holds unpublished edits
  locked: false,       // true when the published project is password-protected
  rows: [],            // card rows (objects keyed by column name, plus _id, _i)
  fields: [],          // column names, including derived ones
  rawFields: [],       // column names as they are in the sheet
  byId: new Map(),
  roles: {},           // resolved field roles {id,name,cost,type,faction,rarity}
  dataInfo: { status: 'idle' },
  ev: new Emitter(),
};
