import type { Meta, StoryObj } from '@storybook/react-vite'
import { ImageEditDialog } from '@/components/ImageEditDialog'
import { useStore } from '@/lib/store'
import type { DesignToken } from '../../shared/designTokens'

/**
 * "Edit with AI…" and "Extract object…" on a picked picture: the prompt the image model gets. In the editor Run
 * sends it and the result lands in the picture's place; here there is no picture, so Run only closes.
 */
const meta = { title: 'Flows/AI image edit' } satisfies Meta
export default meta

type Story = StoryObj<typeof meta>

const colour = (name: string, value: string, order: number): DesignToken => ({
  name: `--color-${name}`,
  type: 'color',
  value,
  order,
  updatedAt: 0,
  updatedBy: 'story',
})

/** A canvas with a small brand palette, so the colour chips show. */
function withTokens(tokens: DesignToken[]) {
  const canvas = useStore.getState().canvas
  useStore.setState({
    canvas: { ...(canvas ?? { id: 'story', name: 'Story', frames: [], components: [] }), tokens } as never,
  })
}

/** The prompt, the presets and the canvas's colours. */
export const Edit: Story = {
  render: () => {
    withTokens([colour('brand', '#0177d3', 0), colour('ink', '#111111', 1), colour('sun', '#f5b301', 2)])
    return <ImageEditDialog mode="edit" onClose={() => {}} />
  },
}

/** A canvas without colour tokens: no colour row. */
export const EditWithoutTokens: Story = {
  render: () => {
    withTokens([])
    return <ImageEditDialog mode="edit" onClose={() => {}} />
  },
}

/** The one thing to keep. */
export const Extract: Story = { render: () => <ImageEditDialog mode="extract" onClose={() => {}} /> }
