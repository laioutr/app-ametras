import { defineOrchestr } from '#imports';
import { AMETRAS_APP } from '../settings';

export const defineAmetras = defineOrchestr.meta({ app: AMETRAS_APP, label: 'Ametras MÖVE' });
