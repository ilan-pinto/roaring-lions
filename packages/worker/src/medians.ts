/** SQL for the /stats medians: an aggregate that puts a column's values in order in one JSON array, and what stands at a place of it.
 *  An aggregate reads no row twice, where ranking the rows beside each other reads each four times (GH-3004). */
export const inOrder = (x: string): string => `json_group_array(${x} ORDER BY ${x}) FILTER (WHERE ${x} IS NOT NULL)`;
/** `place` from 0. */
export const placeOf = (list: string, place: string): string => `(${list} ->> ('$[' || (${place}) || ']'))`;
/** The middle one of an odd count, the mean of the middle two of an even one, null for none. */
export const middleOf = (list: string): string => `(${placeOf(list, `(json_array_length(${list}) - 1) / 2`)} + ${placeOf(list, `json_array_length(${list}) / 2`)}) / 2.0`;
