import { Composition } from "remotion";
import { MeasurablyDemo } from "./MeasurablyDemo";

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="MeasurablyDemo"
      component={MeasurablyDemo}
      durationInFrames={900}
      fps={30}
      width={1920}
      height={1080}
    />
  );
};
