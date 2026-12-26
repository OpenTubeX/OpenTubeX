/** One owned session prevents different windows from controlling each other. */
export class CastSession {
  constructor({ discover, createMedia, randomId, powerSaveBlocker }) {
    this.discoverDevices = discover
    this.createMedia = createMedia
    this.randomId = randomId
    this.powerSaveBlocker = powerSaveBlocker
    this.devices = new Map()
    this.active = null
    this.starting = false
    this.discovery = null
  }

  async discover() {
    if (!this.discovery) {
      this.discovery = this.discoverDevices().then(devices => {
        this.devices = new Map(devices.map(device => [device.id, device]))
        return devices.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
      }).finally(() => { this.discovery = null })
    }
    return this.discovery
  }

  owned(ownerId, castId) {
    return this.active && this.active.ownerId === ownerId && this.active.castId === castId ? this.active : null
  }

  updatePowerSaveBlocker(cast) {
    if (this.isPlaying(cast)) {
      if (cast.powerSaveBlockerId === null) cast.powerSaveBlockerId = this.powerSaveBlocker?.start('prevent-app-suspension') ?? null
    } else this.releasePowerSaveBlocker(cast)
  }

  releasePowerSaveBlocker(cast) {
    if (cast.powerSaveBlockerId === null) return
    const id = cast.powerSaveBlockerId
    cast.powerSaveBlockerId = null
    this.powerSaveBlocker.stop(id)
  }
}
