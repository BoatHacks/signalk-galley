// Vendored Preact, hooks, htm and signals, imported by relative path.
import { h, render, Fragment } from '../vendor/preact/preact.module.js'
import { useState, useEffect, useMemo, useRef, useCallback } from '../vendor/preact/hooks.module.js'
import htm from '../vendor/htm/htm.module.js'
import { signal, computed, effect, batch } from '../vendor/signals/signals.module.js'

export const html = htm.bind(h)
export { h, render, Fragment, useState, useEffect, useMemo, useRef, useCallback, signal, computed, effect, batch }
