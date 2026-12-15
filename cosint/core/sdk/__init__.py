"""Surface publique du SDK cosint — reexports stables depuis core.module_base.

Les auteurs tiers importent depuis `core.sdk` uniquement. Les deplacements
internes dans `core.module_base` restent transparents tant que cette surface
expose les symboles documentes dans MODULE_SDK.md.
"""
from __future__ import annotations

from core.module_base import (
    BaseModule,
    Blocked,
    BlockedByTarget,
    BlockedReason,
    ConfigMissingError,
    Context,
    Degraded,
    FatalModuleError,
    Finding,
    HealthStatus,
    ModuleCancelled,
    ModuleError,
    ModuleStatus,
    NamespacedCache,
    ProbeContext,
    RateBucket,
    ScopedHttpClient,
    ScopedResponse,
    Target,
    TransientError,
)

__all__ = [
    "BaseModule",
    "Blocked",
    "BlockedByTarget",
    "BlockedReason",
    "ConfigMissingError",
    "Context",
    "Degraded",
    "FatalModuleError",
    "Finding",
    "HealthStatus",
    "ModuleCancelled",
    "ModuleError",
    "ModuleStatus",
    "NamespacedCache",
    "ProbeContext",
    "RateBucket",
    "ScopedHttpClient",
    "ScopedResponse",
    "Target",
    "TransientError",
]
