// Every optional feature the web app knows about. Which ones are active is decided by the server
// (FEATURE_<NAME> settings), so disabling a feature there also hides it here.
import type { ClientFeature } from '../featureKit'
import { invoicesFeature } from './invoices'
import { paymentsFeature } from './payments'

export const ALL_FEATURES: ClientFeature[] = [invoicesFeature, paymentsFeature]
