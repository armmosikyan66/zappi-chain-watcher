import { toAddressVariants } from '../src/address.js';
const spark = (sp: string) => toAddressVariants(sp, null, 'MAINNET')[0]!;
const wallet = spark(
  'sp1pgssxate4m5p3y0u8g5vhea38et9qvw5vfytgg8m88wtxzze3arjk3gnx42kxc',
);
const pot = spark(
  'sp1pgss9yjrkkhtuztyy5tfqeurlal2tnxp7hqdjglwkrmwga2sf4j06sznn4ew4f',
);
const archived = spark(
  'sp1pgssxvrjudgtd2r8zf5w888te0h4nhx73yy273e7mctvfc5zkhpqxc9679edd2',
);
console.log(`
INSERT INTO "ZappiWalletLink"("sparkAddress") VALUES ('${wallet}');
INSERT INTO "ZappiAgentPot"("sparkAddress","archivedAt") VALUES ('${pot}', NULL), ('${archived}', now()), (NULL, NULL);
`);
