# LogoSync - Codebase Workspace Rules

## Overview
This workspace is a monorepo for LogoSync, a desktop application architecture with three main packages:
- `relay/` - Communication relay/broker layer
- `desktop-backend/` - Desktop backend services
- `desktop-ui/` - Desktop frontend UI

## Primary Operations

### Memory Files (MANDATORY)
**CLAUDE.md** - Documented workspace rules, patterns, and guidelines for continued work.

**CODEBASE_MAP.md** - Index of all files and symbols across the codebase. Updated after every code change.

**STATE.md** - Cross-session memory containing:
- Architectural decisions and rationale
- RPC schemas and interfaces
- Build commands and test results
- TODOs and open questions

**Template for STATE.md updates after task completion:**
```
## [Date] - [Task Summary]
- **Decision**: [What decision was made]
- **Rationale**: [Why this decision]
- **RPC**: [If applicable - add/update schema]
- **Build**: [Build command and status]
- **Tests**: [Test command and outcomes]
- **TODO**: [Any outstanding items]
```

### Workflow Requirements

1. **Before any code change**, must:
   - Update `CODEBASE_MAP.md` with new file paths and symbols
   - Update `STATE.md` with task summary and outcomes

2. **When working on multiple packages**, follow this order:
   1. Check `CODEBASE_MAP.md` for existing structure
   2. Read `STATE.md` for contextual background
   3. Execute task
   4. Update both memory files

3. **Targeted lookups only**:
   - Use `CODEBASE_MAP.md` for symbol references
   - Use `STATE.md` for architectural context
   - Do not use when memory files are out of sync

## Package Structure

### relay/
- Core communication/broker layer
- Event bus and message routing
- Core utilities and type definitions

### desktop-backend/
- Desktop-specific backend services
- Integration with host platform
- State management and persistence

### desktop-ui/
- Desktop frontend application
- UI components and layouts
- User interaction handlers

## Build Commands
(To be added as development progresses and build system is defined)

## Testing Commands
(To be added as test infrastructure is defined)

## Development Workflow
1. Create feature branch per package
2. Make focused, incremental changes
3. Update memory files immediately after each change
4. Run tests/build commands when applicable
5. Commit with clear message referencing current task/state

## Important Notes
- Always update `CODEBASE_MAP.md` first when adding/removing files
- Always update `STATE.md` after completing tasks with decisions or changes
- Never work across packages in a single commit
- Backwards-incompatible changes must update RPC schemas in both definition and protocol files
