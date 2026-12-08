"use strict"

const { contextBridge } = require("electron")

contextBridge.exposeInMainWorld("zfundpilotDesktop", {
  isDesktop: true,
  platform: process.platform,
})
