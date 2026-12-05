import { Link } from 'react-router-dom'
import { Compass } from 'lucide-react'
import { EmptyState } from '../components/ui'

export default function NotFound() {
  return (
    <EmptyState
      icon={Compass}
      title="You’ve wandered off the map"
      action={
        <Link className="btn btn--primary" to="/">
          Back to the dashboard
        </Link>
      }
    >
      This page doesn’t exist — perhaps it was swallowed by a gelatinous cube.
    </EmptyState>
  )
}
