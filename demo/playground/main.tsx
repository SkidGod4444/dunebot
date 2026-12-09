// The demo page. With no query it shows the Hope scene; ?capture=<name>
// is the route scripts/film.mjs films (native timers, no viewer around it).
const params = new URLSearchParams(location.search)
const { mount } = await import('./preview')
await mount(params.get('capture') ?? 'hope', params.get('still') === '1')

export {}
