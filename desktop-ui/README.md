# LogoSync Desktop UI

A desktop application for syncing logo files between computers using a centralized relay system.

## Tech Stack

- **React 18** - UI framework
- **TypeScript** - Type safety
- **Vite** - Build tool and dev server
- **Tailwind CSS** - Utility-first CSS framework
- **shadcn/ui** (planned) - Reusable UI components

## Project Structure

```
desktop-ui/
├── src/
│   ├── components/       # React components
│   │   ├── ActivityDrawer.tsx
│   │   ├── Pane.tsx
│   │   ├── TopBar.tsx
│   │   └── TransferRail.tsx
│   ├── hooks/            # Custom React hooks
│   │   └── useRelayStatus.ts
│   ├── api/              # API client
│   │   └── client.ts
│   ├── types/            # TypeScript types
│   │   └── index.ts
│   ├── utils/            # Helper functions
│   │   └── helpers.ts
│   ├── App.tsx           # Main application component
│   ├── main.tsx          # Entry point
│   └── index.css         # Global styles and design tokens
├── index.html            # HTML template
├── package.json          # Dependencies and scripts
├── tsconfig.json         # TypeScript configuration
├── vite.config.ts        # Vite configuration
└── tailwind.config.js    # Tailwind configuration
```

## Getting Started

### Prerequisites

- Node.js 18+ installed
- pnpm (recommended) or npm

### Installation

1. Install dependencies:
```bash
pnpm install
```

Or using npm:
```bash
npm install
```

### Environment Setup

1. Copy the example environment file:
```bash
cp .env.example .env
```

2. Configure your backend API URL in `.env`:
```env
VITE_API_BASE_URL=http://localhost:3001
VITE_APP_ENV=development
```

### Development

Start the development server:
```bash
pnpm dev
```

Or with npm:
```bash
npm run dev
```

The application will be available at `http://localhost:5173/`

### Build

Build for production:
```bash
pnpm build
```

Or with npm:
```bash
npm run build
```

### Preview

Preview the production build:
```bash
pnpm preview
```

Or with npm:
```bash
npm run preview
```

## Features

### Dual-Pane Layout

- **Left Pane (This PC)**: Browse and select logos on your local computer
- **Right Pane (Remote/Control Print)**: View and manage remote logos

### Transfer Controls

- Push selected logos to remote system
- Pull logos from remote system
- Drag-and-drop support from Windows Explorer

### Activity Tracking

- Real-time transfer progress
- Transfer history
- Cancel running transfers

### Keyboard Shortcuts

- `Ctrl+R` - Refresh/reload
- `Escape` - Clear selection
- `Backspace` - Navigate up

## Design Tokens

The UI uses a light-mode utility aesthetic similar to Linear and Raycast:

- **Canvas**: `#F7F8FA`
- **Panels**: `#FFFFFF`
- **Borders**: `#E5E7EB`
- **Primary Text**: `#0F172A`
- **Secondary Text**: `#64748B`
- **Accent**: `#1D4ED8` (blue)
- **Online**: `#10B981` (green)
- **Syncing**: `#F59E0B` (amber)
- **Offline**: `#EF4444` (red)

## Development Notes

### TypeScript Configuration

- Strict mode enabled
- Path aliases configured (`@/*` pointing to `./src/*`)
- JSX with React 18 transformed to React DOM

### Build Configuration

- Vite bundler with React plugin
- Optimized bundle size
- Fast HMR (hot module replacement)

### Tailwind CSS

- Custom color palette
- Responsive utilities
- Dark mode support ready (disabled for light-mode only)

## API Integration

The client (`src/api/client.ts`) provides typed methods for all backend operations:

- Relay status and peer management
- Folder and logo browsing
- Transfer operations (push/pull)
- Activity tracking

Note: The API base URL is configurable via environment variable.

## Future Enhancements

- shadcn/ui component integration
- Overwrite warning system
- Better error handling and user feedback
- File comparison and conflict resolution
- Batch operations (multi-select edit)
- Full keyboard navigation
- Internationalization (i18n)

## License

Proprietary - LogoSync
