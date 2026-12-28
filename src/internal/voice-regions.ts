// What List Voice Regions answered the contract run (45916746107). A channel takes one of these ids.
const region = (id: string, name: string, optimal = false) => ({
  id,
  name,
  custom: false,
  deprecated: false,
  optimal,
});
export const VOICE_REGIONS = [
  region("brazil", "Brazil"),
  region("hongkong", "Hong Kong"),
  region("india", "India"),
  region("japan", "Japan"),
  region("rotterdam", "Rotterdam"),
  region("singapore", "Singapore"),
  region("southafrica", "South Africa"),
  region("sydney", "Sydney"),
  region("us-central", "US Central"),
  region("us-east", "US East"),
  region("us-south", "US South"),
  region("us-west", "US West", true),
];

export const isVoiceRegion = (id: unknown) =>
  VOICE_REGIONS.some((known) => known.id === id);
