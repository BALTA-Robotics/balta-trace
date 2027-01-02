// Start options, for opening Balta Trace from another app: --project=<name> --address=<robot address>.
export function parseStartArgs(argv) {
  const value = (name) => argv.findLast((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3).trim() || null;
  const address = value('address');
  return { project: value('project'), address: address && /^[\w.-]+(:\d+)?$/.test(address) ? address : null };
}

// The start address is for this run only: the address saved before stays, unless the user types another one.
export function settingsToSave(settings, { address, saved }) {
  return address && settings.address === address ? { ...settings, address: saved } : settings;
}
