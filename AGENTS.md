# Presentation rules
- Keep movement-form responsive overrides local to the movement page and its dialogs; shared UI primitives serve other pages and must not change for a page-specific layout fix.
- Render quick-entry controls from one shared field list for mobile and desktop; this keeps the same state and save behavior in both layouts.
- Keep the sidebar content flex item at min-width: 0; wide tables must scroll inside the page rather than expand the mobile viewport.

# Home-screen support
- Keep installability manifest-only with stable root id, scope and start URL; no app-shell service worker is needed without an explicit offline requirement.
- Serve installation icons as local public PNG files so manifest and Apple head links resolve directly without asset-pointer parsing.
