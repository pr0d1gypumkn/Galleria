// How optional features plug into the web app. The server reports which features are on
// (Query.enabledFeatures); only those register their pages, nav links and slot components.
// Core screens render <Slot name="..."/> at fixed spots and never import feature code.
import React, { createContext, useContext } from 'react'
import type { Viewer } from './auth'

/** The places on core screens where features can add UI, and the props each receives. */
export type SlotProps = {
  /** Shoot page, below the photographer's panels / above the photos. */
  'shoot.panel': { shoot: { id: string; title: string; sharedWith: string[] | null }; isOwner: boolean }
  /** Invoice page action bar (provided by the invoices feature, filled by e.g. payments). */
  'invoice.actions': { invoice: { id: string; status: string }; isOwner: boolean }
}
export type SlotName = keyof SlotProps

export type ClientFeature = {
  name: string
  navLinks?: (viewer: Viewer) => { to: string; label: string }[]
  routes?: { path: string; element: React.ReactElement; requiresSignIn: boolean }[]
  slots?: { [K in SlotName]?: React.ComponentType<SlotProps[K]> }
}

const FeaturesContext = createContext<ClientFeature[]>([])
export const FeaturesProvider = FeaturesContext.Provider
export const useFeatures = () => useContext(FeaturesContext)
export const useFeatureEnabled = (name: string) => useFeatures().some((f) => f.name === name)

/** Renders whatever the enabled features contribute to this spot (often nothing). */
export function Slot<K extends SlotName>({ name, ...props }: { name: K } & SlotProps[K]) {
  const features = useFeatures()
  return (
    <>
      {features.map((f) => {
        const Component = f.slots?.[name] as React.ComponentType<SlotProps[K]> | undefined
        return Component ? <Component key={f.name} {...(props as unknown as SlotProps[K])} /> : null
      })}
    </>
  )
}
