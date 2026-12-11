import { defineCloudflareConfig } from '@opennextjs/cloudflare';

// Every page reads the database on each request, so no page cache is configured.
export default defineCloudflareConfig({});
