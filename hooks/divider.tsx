import type { ClientModule } from 'claude-code'

// The line between the two panels. Drag it with the mouse: each move while the
// left button is held posts how many rows the pointer is from the line, and
// the hooks module moves the split by that much.
const Divider: ClientModule<null, { dragging: boolean }> = (_, surface) => {
  const { Text } = surface.elements
  if (surface.state === undefined) {
    surface.onPointer(e => {
      if (e.type === 'down' && e.button === 'left') surface.setState({ dragging: true })
      else if (e.type === 'up') surface.setState({ dragging: false })
      else if (e.type === 'move' && e.button === 'left' && e.y !== 0) surface.post(e.y)
    })
    surface.setState({ dragging: false })
  }
  const width = Math.max(1, surface.columns)
  const mark = ' ⋯ drag ⋯ '
  const side = Math.max(0, Math.floor((width - mark.length) / 2))
  return Text({
    color: surface.state?.dragging ? 'claude' : 'inactive',
    children: '─'.repeat(side) + mark + '─'.repeat(Math.max(0, width - side - mark.length)),
  })
}

export default Divider
