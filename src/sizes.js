'use strict';
// Shirt sizes (Eddie, Dec 15 2026): adult sizes go up to 4XL. Youth sizes are for guest shirts only
// (family members who come along); employees always pick an adult size.
const ADULT = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL'];
const YOUTH = ['Youth XS', 'Youth S', 'Youth M', 'Youth L', 'Youth XL'];
const GUEST = [...YOUTH, ...ADULT];
module.exports = { ADULT, YOUTH, GUEST };
