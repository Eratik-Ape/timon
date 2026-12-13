# Permission request example

This host-only example requires API 26. Enable developer mode to install the
unsigned template from the repository root.

```sh
timon plugin add ./examples/plugin-permission-request
```

On activation, the plugin requests approval for mission spawning and for
`status.example.com`, the host named in its manifest. It logs the two statuses
without making an HTTP call or starting a mission.

When adapting the template, ask when the feature needs the permission. Proceed
with the operation on `granted`, show that an administrator's decision is
needed on `pending`, and stop the operation on `denied`. Read the status again
the next time the feature is used. Each operation still applies its own checks.
