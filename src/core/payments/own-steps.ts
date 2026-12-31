// kalfa's own list of the steps that can cause a payment. It is data alone: what
// an entry says is in steps.ts, and docs/adr/0010-payment-guard.md says where the
// list comes from and what it leaves out.
import { type PaymentSteps, paymentSteps } from './steps.ts';

const SERVER = 'a server that is paid by the hour';
const VOLUME = 'a volume that is paid by the month';
const BALANCER = 'a load balancer that is paid by the month';
const ADDRESS = 'an address that is paid by the month';
const STORAGE = 'a storage box that is paid by the month';
const HETZNER = 'api.hetzner.cloud/v1';

const kluster = (words: string[], buys: string, unless: string[] = []) => ({ program: 'kluster', words, flags: ['--apply'], unless, buys });
const hcloud = (words: string[], buys: string) => ({ program: 'hcloud', words, buys });

export const OWN_STEPS: PaymentSteps = paymentSteps.parse({
	commands: [
		kluster(['up'], 'an address and the servers of a cluster'),
		kluster(['cp', 'init'], SERVER),
		kluster(['node', 'add'], SERVER, ['--provisioner=manual']),
		kluster(['node', 'replace'], SERVER),
		kluster(['reset'], 'a new server for each Worker'),
		kluster(['rehearse', 'core'], 'the servers of a rehearsal'),
		kluster(['shared'], ADDRESS),
		kluster(['db', 'create'], VOLUME),
		kluster(['services', 'seed'], BALANCER),
		{ program: 'kluster', flags: ['--apply', '--allow-unexpected'], buys: 'whatever its plan has beside what was meant' },
		...['terraform', 'tofu'].map((program) => ({ program, words: ['apply'], 'by-provider': true, buys: 'what its plan creates at a provider that costs money' })),
		hcloud(['server', 'create'], SERVER),
		hcloud(['server', 'change-type'], 'a server of another price'),
		hcloud(['server', 'enable-backup'], 'backups that are paid by the month'),
		hcloud(['server', 'create-image'], 'an image that is paid by the month'),
		hcloud(['volume', 'create'], VOLUME),
		hcloud(['volume', 'resize'], VOLUME),
		hcloud(['load-balancer', 'create'], BALANCER),
		hcloud(['load-balancer', 'change-type'], BALANCER),
		hcloud(['primary-ip', 'create'], ADDRESS),
		hcloud(['floating-ip', 'create'], ADDRESS),
		hcloud(['storage-box', 'create'], STORAGE),
		hcloud(['storage-box', 'change-type'], STORAGE),
	],
	requests: [
		{ url: `${HETZNER}/servers`, buys: SERVER },
		{ url: `${HETZNER}/servers/*/actions/change_type`, buys: 'a server of another price' },
		{ url: `${HETZNER}/servers/*/actions/enable_backup`, buys: 'backups that are paid by the month' },
		{ url: `${HETZNER}/servers/*/actions/create_image`, buys: 'an image that is paid by the month' },
		{ url: `${HETZNER}/volumes`, buys: VOLUME },
		{ url: `${HETZNER}/volumes/*/actions/resize`, buys: VOLUME },
		{ url: `${HETZNER}/load_balancers`, buys: BALANCER },
		{ url: `${HETZNER}/load_balancers/*/actions/change_type`, buys: BALANCER },
		{ url: `${HETZNER}/primary_ips`, buys: ADDRESS },
		{ url: `${HETZNER}/floating_ips`, buys: ADDRESS },
		{ url: 'api.hetzner.com/v1/storage_boxes', buys: STORAGE },
		{ url: 'api.hetzner.com/v1/storage_boxes/*/actions/change_type', buys: STORAGE },
		{ url: 'api.cloudflare.com/client/v4/accounts/*/registrar/registrations', buys: 'a domain that is paid by the year' },
		...['api.ovh.com', 'eu.api.ovh.com', 'ca.api.ovh.com', 'api.us.ovhcloud.com'].map((host) => ({ url: `${host}/**/order/cart/*/checkout`, buys: 'an order at OVH' })),
	],
	tools: [],
});

/** Programs that run the command behind a word of theirs, so that one is judged and not they. */
export const PASS_ON: ReadonlyMap<string, string> = new Map([['kluster', 'exec']]);

/** The providers of Terraform whose apply buys nothing, by their names in the registry; one that is not here can cost money. */
export const FREE_PROVIDERS: ReadonlySet<string> = new Set([
	'keycloak/keycloak',
	'mrparkers/keycloak',
	...['archive', 'http', 'local', 'null', 'random', 'template', 'time', 'tls'].map((name) => `hashicorp/${name}`),
]);
