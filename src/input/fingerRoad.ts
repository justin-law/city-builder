/**
 * Roads drawn with a finger (Tools.roadTail, the blue dot). Nothing is drawn until there is a dot to draw from:
 * a tap puts it down where the road starts, a drag that begins on it draws the road, and a drag anywhere else
 * moves the map. After a road the dot sits at its end, so the next drag carries it on. (A mouse draws as it drags.)
 */

/** What a finger pressed on the map does with the road tool once it drags: draw from the dot, or move the map. */
export function fingerPress(hasDot: boolean, onDot: boolean): 'draw' | 'pan' {
  return hasDot && onDot ? 'draw' : 'pan';
}

/** Where the dot goes after a tap at `at`: a tap on the dot leaves it be, anywhere else moves it there (or puts it down). */
export function tapDot<P>(dot: P | null, onDot: boolean, at: P): P {
  return dot && onDot ? dot : at;
}

/** Changing tools: the dot stays from one road type to another (a road starts there as well as anywhere), else it goes. */
export function keepDot(from: string, to: string): boolean {
  return from === 'road' && to === 'road';
}

/** The draft line while a finger has no start yet. */
export const FINGER_START = 'Tap where the road starts';
