# Whittle reference

A script is a list of lines. Each line starts with one of four words:

    units m                             what 1 stands for (m, cm, mm ...); a label only
    let r = 0.4                         a value to use later
    fn leg(x, y, h = 1) = cylinder(0.05, h).move(x, y, 0)       your own shape or sum; inputs can have defaults
    part seat = box(1, 1, 0.1).paint("wood")                    a piece you see in the finished model

Only `part` lines show. Use `let` for cutters and pieces you only build with. Names are used after they are made. `#` starts a comment. A line that starts with a dot carries on the line above, and anything inside brackets can run over several lines.

Z is up. x goes right, y goes back. **Angles are in degrees everywhere.** Values can be given in order or by name: `box(2, 1, 0.5, round: 0.05)`.

## Shapes

All shapes stand on z = 0 and are centred on x and y, except sphere and torus (centred on 0, 0, 0), and extrude, lathe, tube, sweep and loft (they stay where their points are).

    box(w, d, h, round: 0, corners: 0)          w along x, d along y; round softens every edge, corners only the 4 upright ones
    cylinder(r, h, top: r, bevel: 0, sides: 48) top is the radius at the top, bevel cuts both rims
    cone(r, h, top: 0, sides: 48)
    sphere(r, sides: 48)
    torus(r, tube, sides: 48)                   r to the middle of the tube, lying flat
    extrude(points, h, top: 1, twist: 0, bevel: 0, holes: [...])  a flat outline pushed up; top scales the far end; holes is a list of outlines
    lathe(points, sides: 64, angle: 360)        [[radius, height], ...] turned around z. The outline must close, so include the axis points (radius 0) for a filled shape
    tube(points, r, sides: 12, closed: false)   a round bar along a 3D path; r can be a list, one for each point
    sweep(outline, points, scale: 1, closed: false)   any outline along a path; scale is the size at the end
    loft([[height, outline], ...])              blends from one outline to the next
    gear(teeth, module, h, bore: 0)             a spur gear; its working radius is teeth * module / 2

## Outlines and paths (lists of points)

    circle(r)   rect(w, d, corners: 0)   polygon(sides, r)   star(tips, r, inner)
    arc(r, from, to, steps: 24)                 part of a circle, in degrees
    curve(points, steps: 8, closed: false)      a smooth line through the points, flat or 3D
    [[0, 0], [2, 0], [2, 1]]                    your own points

## Actions on a solid

    .move(x, y, z)      .move(z: 2)             
    .turn(x, y, z)      .turn(z: 45)            turns around 0, 0, 0: first x, then y, then z
    .scale(k)           .scale(x, y, z)
    .mirror("x")                                flips to the other side
    .join(a, b, ...)                            melts solids into one
    .cut(a, b, ...)                             takes solids away
    .keep(a)                                    keeps only what is inside both
    .ring(n, angle: 360)                        n copies around the z axis; move it out from the middle first
    .row(n, x, y, z)                            n copies, each moved by x, y, z from the last
    .smooth(angle)                              edges flatter than this look round (default 32); .smooth(0) shows every facet
    .paint(colour, metal: 0, rough: 0.6, glow: 0, alpha: 1)

A colour is "#c0392b", [0.8, 0.2, 0.1] or a name: white black grey silver red orange yellow green blue navy purple pink brown wood gold brass copper steel stone concrete brick glass water grass cream.

`group(a, b, ...)` puts solids together without melting them. It is much faster than join, so use it for repeated or separate pieces, also when they overlap. Use join only when you will cut the result or need one clean skin.

## Sums, lists and loops

    + - * / % ^    == != < > <= >=    && || !    test ? yes : no    pi
    sin cos tan asin acos atan2 sqrt abs floor ceil round min max exp log hypot    random(seed) gives 0 to 1
    list[0]   list[-1]   len(list)   [1, 2, 0] + [0, 0, 1]   listA + listB
    0..8                                        0, 1, ... 7
    [for i in 0..8: i * 2]                      a list
    group(for i in 0..8: box(1, 1, 1).move(i * 2, 0, 0))
    group(for x in [-1, 1], y in [-1, 1]: leg(x, y))

## Rules

- Every part must be a closed solid. All shapes are closed already.
- Make cutters stick out past what they cut, and overlap joined pieces by a little (0.02) instead of only touching.
- Pieces of one group used as a cutter must not overlap each other. Give them to cut one by one instead: `a.cut(b, c)`.
- Paint a part at the end of its line; one part has one paint.
- Sizes must be above 0.

## Example

    # A stool with a hole to carry it by
    units m
    let height = 0.45
    fn leg(a) = tube([[0.13, 0, height], [0.19, 0, 0]], 0.016).turn(z: a)
    part seat = cylinder(0.17, 0.035, bevel: 0.006)
      .cut(box(0.1, 0.03, 0.1, corners: 0.014).move(z: -0.03))
      .move(z: height)
      .paint("#c98f5a", rough: 0.55)
    part legs = group(for a in [45, 135, 225, 315]: leg(a)).paint("#2b2d31", metal: 0.6, rough: 0.4)
    part brace = torus(0.165, 0.008).move(z: 0.17).paint("#2b2d31", metal: 0.6, rough: 0.4)
    part feet = cylinder(0.02, 0.012).move(0.19, 0, 0).ring(4).turn(z: 45).paint("black", rough: 0.9)
