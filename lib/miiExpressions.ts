// Expressions accepted by mii-unsecure.ariankordi.net (its swagger docs list the
// names; the Miitomo ones are numeric ids from the renderer's own page).
export interface ExpressionGroup {
  label: string;
  items: [value: string, label: string][];
}

const EXPRESSION_GROUPS: ExpressionGroup[] = [
  { label: "Standard", items: [
    ["normal", "Normal"],
    ["smile", "Smile"],
    ["anger", "Anger"],
    ["sorrow", "Sorrow"],
    ["surprise", "Surprise"],
    ["blink", "Blink"],
    ["normal_open_mouth", "Normal (open mouth)"],
    ["smile_open_mouth", "Smile (open mouth)"],
    ["wink_left", "Wink left"],
    ["wink_right", "Wink right"],
    ["frustrated", "Frustrated"]
  ] },
  { label: "More", items: [
    ["happy", "Happy"],
    ["like", "Like"],
    ["like_wink_left", "Like wink left"],
    ["like_wink_right", "Like wink right"],
    ["surprised", "Surprised"],
    ["puzzled", "Puzzled"],
    ["open_mouth", "Open mouth"],
    ["surprise_open_mouth", "Surprise (open mouth)"],
    ["anger_open_mouth", "Anger (open mouth)"],
    ["sorrow_open_mouth", "Sorrow (open mouth)"],
    ["blink_open_mouth", "Blink (open mouth)"],
    ["wink_left_open_mouth", "Wink left (open mouth)"],
    ["wink_right_open_mouth", "Wink right (open mouth)"]
  ] },
  { label: "Miitomo", items: [
    ["19", "Bored"],
    ["20", "Bored open mouth"],
    ["21", "Sigh mouth straight"],
    ["22", "Sigh"],
    ["23", "Disgusted mouth straight"],
    ["24", "Disgusted"],
    ["25", "Love"],
    ["26", "Love mouth open"],
    ["27", "Determined mouth straight"],
    ["28", "Determined"],
    ["29", "Cry mouth straight"],
    ["30", "Cry"],
    ["31", "Big smile mouth straight"],
    ["32", "Big smile"],
    ["33", "Cheeky"],
    ["35", "Resolve eyes funny mouth"],
    ["36", "Resolve eyes funny mouth open"],
    ["37", "Smug"],
    ["38", "Smug mouth open"],
    ["39", "Resolve"],
    ["40", "Resolve mouth open"],
    ["41", "Unbelievable"],
    ["43", "Cunning"],
    ["45", "Raspberry"],
    ["47", "Innocent"],
    ["49", "Cat"],
    ["51", "Dog"],
    ["53", "Tasty"],
    ["55", "Money mouth straight"],
    ["56", "Money"],
    ["57", "Confused mouth straight"],
    ["58", "Confused"],
    ["59", "Cheerful mouth straight"],
    ["60", "Cheerful"],
    ["61", "Blank"],
    ["63", "Grumble mouth straight"],
    ["64", "Grumble"],
    ["65", "Moved mouth straight"],
    ["66", "Moved (aka pleading face)"],
    ["67", "Singing mouth small"],
    ["68", "Singing"],
    ["69", "Stunned"]
  ] }
];

export default EXPRESSION_GROUPS;
