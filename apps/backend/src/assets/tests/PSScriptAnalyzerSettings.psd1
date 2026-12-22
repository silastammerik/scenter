# Settings for PSScriptAnalyzer (see README.md in this directory).
@{
    Severity     = @('Error', 'Warning')
    ExcludeRules = @(
        # Style only: internal helpers such as Get-ScServices or
        # Unregister-ScTasks are named after what they return or remove.
        'PSUseSingularNouns',
        # The scripts are not interactive cmdlets; -WhatIf/-Confirm would
        # never be used by the Scheduled Tasks that call them.
        'PSUseShouldProcessForStateChangingFunctions',
        # The installer talks to the administrator in the console.
        'PSAvoidUsingWriteHost'
    )
}
